# TrackVelio frontend review

The website and Compose preview follow the approved monochrome design. Both use Barlow ExtraBold Italic branding, neutral surfaces, and tabular race timers. The separate visual prototype referenced in the brief was unavailable in this workspace at implementation start, so this pass follows the brief's written design decisions.

| Entry | Flow to review |
| --- | --- |
| Website | Split hero, How it works, illustrative results, final Connect Camera action, and footer. Check the same page on a narrow phone and a laptop. |
| Web connection modal | Open from either Connect Camera button or `?connect=1`. Try an incorrect code, the demo code `482731`, and QR pairing. Close using Close or Escape. |
| Android entrance | Choose Camera or Race Controller immediately. |
| Android Camera | Inspect code, QR, Copy Link, and Share Link. Simulate connection. Suggest, adjust, and confirm the line. Toggle simulated capture with the demo start/end controls. |
| Android Race Controller | Try code entry and the camera QR scan simulation. Confirm simulated camera calibration, select a distance and format, and start a race. Access history from the header. |
| Web race dashboard and results | Start the race from the dashboard and follow laps and provisional places there. End the race to open a separate page with the final elapsed time, finishers, and snapshots. Open a photo to review or correct the chest number, then return to the dashboard or reopen the results from History. |

Try a 1600 m lap race on a 400 m track with four required crossings. The first detected crossing arrives a few seconds after Start. At four crossings the runner can receive a finishing position. Change the crossing count to review a course with a partial first lap. A missing number is displayed as **Unknown** with a review flag and temporary runner ID.

The browser displays its own QR for Camera mode to scan. The native Race Controller scans the code displayed by Camera mode. Both QR interactions are labelled simulations in this preview. Screens show still evidence; the demo contains no replay clip.
