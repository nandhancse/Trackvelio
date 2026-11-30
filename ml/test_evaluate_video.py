import unittest

from evaluate_video import score_annotations


class AnnotationTests(unittest.TestCase):
    def test_counts_disagreements_and_torso_error(self):
        landmarks = [None] * 17
        landmarks[5] = [0.25, 0.25]
        landmarks[6] = [0.35, 0.25]
        predicted = [[0.0, 0.0, 0.0]] * 17
        predicted[5] = [0.28, 0.29, 0.9]
        predicted[6] = [0.35, 0.25, 0.2]
        box = [0.1, 0.1, 0.4, 0.8]
        records = [{"frame": 10, "people": [{"box": box, "keypoints": predicted},
                                            {"box": [0.8, 0.1, 0.9, 0.9], "keypoints": predicted}]}]
        labels = {10: [{"box": box, "keypoints": landmarks},
                       {"box": [0.45, 0.1, 0.65, 0.8], "keypoints": landmarks}]}
        result = score_annotations(records, labels)
        self.assertEqual(result["matched_people"], 1)
        self.assertEqual(result["missed_people"], 1)
        self.assertEqual(result["false_positives"], 1)
        self.assertEqual(result["missing_matched_torso_points"], 1)
        self.assertAlmostEqual(result["median_torso_error_normalized"], 0.05)

    def test_requires_overlapping_frames(self):
        with self.assertRaises(ValueError):
            score_annotations([{"frame": 0, "people": []}], {3: []})
