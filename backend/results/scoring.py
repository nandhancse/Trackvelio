from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import timedelta
from decimal import Decimal
from functools import partial

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from devices.models import Device
from devices.realtime import publish, role_group
from races.models import Race

from .models import ConfirmedCrossing, CrossingEvent, RaceParticipant, RaceResult, ResultCorrection

MIN_IDENTITY_CONFIDENCE = Decimal("0.90")
MAX_CLOCK_UNCERTAINTY_MS = 100
CORROBORATION_MARGIN_MS = 100
MILLISECOND = timedelta(milliseconds=1)


@dataclass
class RunnerScore:
    participant: RaceParticipant
    passages: list = field(default_factory=list)
    issues: set = field(default_factory=set)
    finish: CrossingEvent | None = None
    place: int | None = None


def scored_evidence(race):
    evidence = race.crossings.filter(timing_review="").order_by("crossed_at", "received_at", "id")
    if race.status == Race.Status.ENDED:
        evidence = evidence.filter(received_at__lte=race.results_cutoff_at or race.ended_at)
    return evidence


def is_finish_plane(event):
    return (event.checkpoint == "finish" and event.crossing_kind == CrossingEvent.Kind.FINISH_PLANE
            and event.source != CrossingEvent.Source.RFID)


def reliable_identity(event):
    return (event.chest_number is not None and not event.review_required
            and event.confidence is not None and event.confidence >= MIN_IDENTITY_CONFIDENCE)


def reliable_clock(event):
    return event.clock_uncertainty_ms is not None and event.clock_uncertainty_ms <= MAX_CLOCK_UNCERTAINTY_MS


def identify_runner(score, observations):
    participant = score.participant
    if not participant.identity_override:
        numbers = {event.chest_number for event in observations if event.chest_number is not None}
        number = next(iter(numbers)) if len(numbers) == 1 else None
        if len(numbers) > 1:
            score.issues.add("Conflicting chest numbers on this camera track.")
        elif number is not None and not any(reliable_identity(event) for event in observations):
            score.issues.add("Chest number confidence is too low.")
        if participant.chest_number != number:
            participant.chest_number = number
            participant.save(update_fields=["chest_number"])
    if participant.chest_number is None:
        score.issues.add("Runner identity is unknown.")


def count_passages(score, observations, passage_tracks, race):
    required = race.crossings_required if race.race_type == Race.Type.LAPS else 1
    seen = set()
    for event in observations:
        if event.crossing_kind == CrossingEvent.Kind.DEPARTURE or event.checkpoint != "finish":
            continue
        if not is_finish_plane(event) or not event.passage_id:
            score.issues.add("An observation lacks verified finish-plane passage information.")
            continue
        if len(passage_tracks[event.passage_id]) > 1:
            score.issues.add("One passage was assigned to multiple camera tracks.")
            continue
        if event.passage_id in seen:
            continue
        seen.add(event.passage_id)
        if event.crossed_at <= race.started_at:
            score.issues.add("A crossing at the start needs review.")
            continue
        if score.passages:
            elapsed = (event.crossed_at - score.passages[-1].crossed_at) // MILLISECOND
            if elapsed <= 0 or elapsed < race.min_lap_interval_ms:
                score.issues.add("A return crossing was too close to the previous passage.")
                continue
        if event.confidence is not None and event.confidence < MIN_IDENTITY_CONFIDENCE:
            score.issues.add("A counted passage has low detection confidence.")
        if event.chest_number is not None and event.review_required and not score.participant.identity_override:
            score.issues.add("A counted passage was flagged by the camera.")
        score.passages.append(event)
        if len(score.passages) == required:
            score.finish = event
            break


def corroborate(secondary, scores, bib_counts):
    by_bib = defaultdict(list)
    assignments = defaultdict(list)
    passage_matches = defaultdict(set)
    for score in scores:
        for event in score.passages:
            if (reliable_identity(event) and reliable_clock(event)
                    and event.chest_number == score.participant.chest_number and bib_counts[event.chest_number] == 1):
                by_bib[event.chest_number].append(event)
    for event in secondary:
        if not (is_finish_plane(event) and event.passage_id and reliable_identity(event) and reliable_clock(event)):
            continue
        candidates = [
            canonical for canonical in by_bib[event.chest_number]
            if abs(canonical.crossed_at - event.crossed_at) <= MILLISECOND * (
                CORROBORATION_MARGIN_MS + canonical.clock_uncertainty_ms + event.clock_uncertainty_ms
            )
        ]
        if len(candidates) == 1:
            canonical = candidates[0].pk
            assignments[(canonical, event.camera_id)].append(event)
            passage_matches[(event.camera_id, event.passage_id)].add(canonical)
    evidence = defaultdict(list)
    for (crossing_id, _), matches in assignments.items():
        if len({(item.runner_tracking_id, item.passage_id) for item in matches}) == 1 and all(
            len(passage_matches[(item.camera_id, item.passage_id)]) == 1 for item in matches
        ):
            evidence[crossing_id].extend(item.pk for item in matches)
    return evidence


def assign_places(scores):
    finishers = [score for score in scores if score.finish]
    if any(not reliable_clock(score.finish) for score in finishers):
        for score in finishers:
            score.issues.add("Finish order needs review because camera clock uncertainty is missing or too high.")
        return

    windows = []
    for score in finishers:
        period = score.finish.clock_uncertainty_ms * MILLISECOND
        windows.append((score.finish.crossed_at - period, score.finish.crossed_at + period, score))
    groups = []
    for start, end, score in sorted(windows, key=lambda window: window[0]):
        if groups and start <= groups[-1][0]:
            limit, group = groups[-1]
            group.append(score)
            groups[-1] = (max(end, limit), group)
        else:
            groups.append((end, [score]))

    place = 1
    uncertain_count = False
    for _, group in groups:
        has_count_issue = any(score.issues for score in group)
        for score in group:
            if uncertain_count:
                score.issues.add("Earlier results have unresolved evidence.")
            if len(group) > 1:
                score.issues.add("Finish times overlap within camera clock uncertainty.")
            if not score.issues:
                score.place = place
        uncertain_count = uncertain_count or has_count_issue
        place += len(group)


def standing_state(race):
    results = RaceResult.objects.filter(participant__race=race).select_related("participant").prefetch_related(
        "participant__confirmed_crossings",
    )
    return {
        str(result.participant_id): {
            "place": result.place, "status": result.status, "issues": result.issues,
            "chest_number": result.participant.chest_number,
            "finish_event_id": str(result.finish_id) if result.finish_id else None,
            "passages": [
                {"event_id": str(item.observation_id), "sequence": item.sequence, "split_ms": item.split_ms}
                for item in sorted(result.participant.confirmed_crossings.all(), key=lambda item: item.sequence)
            ],
        } for result in results
    }


def notify_score(race, actor, kind="race.results_updated", **payload):
    if actor is not None:
        notify = partial(publish, role_group(race.session_id, Device.Role.CONTROLLER), kind, actor,
                         race_id=str(race.pk), **payload)
        transaction.on_commit(notify, robust=True)


def notify_changes(race, actor, previous, current):
    for participant_id, summary in current.items():
        old = previous.get(participant_id)
        if old == summary:
            continue
        recipient = {"participant_id": participant_id}
        if old is None:
            notify_score(race, actor, "participant.detected", **recipient)
        old_passages = old["passages"] if old else []
        old_ids = {item["event_id"] for item in old_passages}
        for passage in summary["passages"]:
            if passage["event_id"] not in old_ids:
                notify_score(race, actor, "crossing.confirmed", **recipient, **passage)
        if race.race_type == Race.Type.LAPS and old_passages != summary["passages"]:
            notify_score(race, actor, "lap.updated", **recipient, crossings_completed=len(summary["passages"]))
        notify_score(race, actor, "result.created" if old is None else "result.updated",
                     **recipient, place=summary["place"], status=summary["status"])
        if summary["issues"] and (old is None or old["issues"] != summary["issues"]):
            notify_score(race, actor, "result.review_required", **recipient, issues=summary["issues"])
    notify_score(race, actor)


def rebuild_score(race, actor):
    previous = standing_state(race)
    primary_tracks = defaultdict(list)
    passage_tracks = defaultdict(set)
    secondary = []
    for event in scored_evidence(race):
        if event.camera_id != race.primary_camera_id:
            secondary.append(event)
            continue
        primary_tracks[event.runner_tracking_id].append(event)
        if is_finish_plane(event) and event.passage_id:
            passage_tracks[event.passage_id].add(event.runner_tracking_id)

    scores = []
    for track, observations in primary_tracks.items():
        participant, _ = RaceParticipant.objects.get_or_create(race=race, camera_id=race.primary_camera_id, tracking_id=track)
        score = RunnerScore(participant)
        identify_runner(score, observations)
        count_passages(score, observations, passage_tracks, race)
        scores.append(score)
    bib_counts = Counter(score.participant.chest_number for score in scores)
    for score in scores:
        chest = score.participant.chest_number
        if chest is not None and bib_counts[chest] > 1:
            score.issues.add("Multiple primary camera tracks claim this chest number.")
    evidence = corroborate(secondary, scores, bib_counts)
    assign_places(scores)

    # Rebuild in capture order inside the calling write transaction. Raw evidence is never rewritten.
    ConfirmedCrossing.objects.filter(participant__race=race).delete()
    for score in scores:
        previous_time = race.started_at
        for sequence, event in enumerate(score.passages, start=1):
            crossing = ConfirmedCrossing.objects.create(
                observation=event, participant=score.participant, sequence=sequence,
                split_ms=(event.crossed_at - previous_time) // MILLISECOND,
            )
            if evidence[event.pk]:
                crossing.corroboration.set(evidence[event.pk])
            previous_time = event.crossed_at

        status = RaceResult.Status.PROVISIONAL
        if score.issues:
            status = RaceResult.Status.REVIEW
        elif race.status == Race.Status.ENDED:
            status = RaceResult.Status.CONFIRMED if score.finish else RaceResult.Status.UNFINISHED
        RaceResult.objects.update_or_create(participant=score.participant, defaults={
            "finish": score.finish, "place": score.place, "status": status, "issues": sorted(score.issues),
        })
    notify_changes(race, actor, previous, standing_state(race))


@transaction.atomic
def correct_score(race_id, actor, data):
    if actor.role != Device.Role.CONTROLLER or not actor.has_active_membership():
        raise PermissionDenied("Only the teacher can correct race results.")
    race = get_object_or_404(Race, pk=race_id, session_id=actor.session_id)
    before = {"cutoff": str(race.results_cutoff_at), "standings": standing_state(race)}
    participant = None
    if data["action"] == "identify":
        participant = get_object_or_404(race.runner_participants, pk=data["participant_id"])
        participant.chest_number = data["chest_number"]
        participant.identity_override = True
        participant.save(update_fields=["chest_number", "identity_override"])
    else:
        if race.status != Race.Status.ENDED:
            raise PermissionDenied("Delayed evidence can be applied after End Race.")
        race.results_cutoff_at = timezone.now()
        race.save(update_fields=["results_cutoff_at"])
    rebuild_score(race, actor)
    ResultCorrection.objects.create(
        race=race, teacher=actor, participant=participant, action=data["action"], reason=data["reason"],
        before=before, after={"cutoff": str(race.results_cutoff_at), "standings": standing_state(race)},
    )
    return race
