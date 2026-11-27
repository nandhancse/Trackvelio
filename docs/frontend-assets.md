# Frontend imagery and font

The built-in ImageGen tool created the track photograph and the contact sheet of fictional adult runners. The same licensed Barlow font and generated assets are packaged with the web and Android previews. The runner images illustrate the demo and do not represent participants.

| Asset | Web file | Android resource |
| --- | --- | --- |
| Empty athletics track | `apps/web/public/media/track.webp` | `apps/android/app/src/main/res/drawable-nodpi/track.webp` |
| Fictional runner snapshots | `apps/web/public/media/runner-1.webp` through `runner-3.webp` | `apps/android/app/src/main/res/drawable-nodpi/runner_1.webp` through `runner_3.webp` |
| Barlow ExtraBold Italic | `apps/web/public/media/Barlow-ExtraBoldItalic.ttf` | `apps/android/app/src/main/res/font/barlow_extrabold_italic.ttf` |

Barlow is distributed under the SIL Open Font License. The license text accompanies the font in each app. [Google Fonts source and license](https://github.com/google/fonts/tree/main/ofl/barlow).

## ImageGen prompts

> Create a photorealistic black-and-white sports editorial image for TrackVelio's website hero, portrait 4:5 composition. The sole subject is an empty, clean outdoor athletics track with a sweeping bend, viewed from low at the outside bend, with crisp parallel white lane lines filling the foreground then arcing to the left into the distance. Textured dark rubber, a low row of seating fading into the far top edge, unobtrusive pale overcast sky at top, layered side lighting, subtle film grain, premium sports magazine photography, high contrast with shadow detail. It should still work as a wide crop centered on the curve. Monochrome neutral grayscale throughout. No people, no brand names, no text, no watermarks, no graphic overlays.

> Generate one wide landscape grayscale contact sheet with exactly three adjacent, equal-width photographic panels touching without gutters, a separate distinct fictional adult athletics runner centered in each third. Premium high-contrast monochrome race timing evidence, each is a waist-up sidelong view of one runner in plain athletics kit at an outdoor track, dynamically mid-stride, face incidental, enough space above heads. Distinct adult runners with varied genders and kit, neutral track background, crisp editorial motion photography, authentic daylight. No printed numbers, no logos, no overlays or labels. Columns will be cropped to become three individual 4:5 or square illustrative snapshots. Strict grayscale.
