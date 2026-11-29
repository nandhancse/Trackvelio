# TrackVelio frontend review

The website and Compose preview share a monochrome palette, Barlow ExtraBold Italic branding, sans-serif controls, and tabular timing. The spacing scale is 4, 8, 12, 16, 24 and 32 px on web or dp on Android. Corners run from 8 for small elements to 12 for controls, 16 for cards, 20 for panels and 24 for dialogs. Web tokens are in `index.css` and Compose tokens are in `TrackTheme.kt`. Common actions have a 48 px or dp baseline touch target. Screen and control transitions take about 180 ms and follow the platform motion settings.

| Entry | Flow to review |
| --- | --- |
| Website | Split hero, How it works, illustrative results, separate Camera Mode and Teacher Dashboard actions, and footer. Check the same page on a narrow phone and a laptop. |
| Browser Camera Mode | Open `?camera=1` or select **Camera Mode**. Verify that Django supplies the six-digit code and that the page shows its QR and confirms a successful pairing. |
| Web connection modal | Open from **Teacher Dashboard** or `?connect=1`. **Type Code** takes the six digits displayed by the camera. **Scan QR Code** fills the code from a session QR image. Both paths require **Connect** and backend authorization before the dashboard opens. |
| Live browser device settings | Select the online camera count in the dashboard header. Add a second camera by code or QR, send a broadcast and an individual test, and compare the acknowledgments and connection states. |
| Live browser race | Select single finish or lap race and set the distance. Start stays on the dashboard and starts the server elapsed clock. Read each participating camera's acknowledgment. End opens the saved race report and preserves the device connection. Reopen the report from **History**. |
| Live crossing observations | With a race running, use **Development simulation** on either paired browser camera. Verify that chest number or **Unknown**, an estimated time, and the camera name appear on the teacher dashboard. Upload the sample photo and open it at full size. Check that the report and History restore the saved observations. |
| Sprint standings | Start a 100 m race and simulate a finish from the primary camera. Review provisional place, chest number, and evidence photo. End the race and reopen the saved standings from History. |
| Lap progress | Start a 1600 m race on a 400 m track with four required crossings. Simulate one departure and four returns for runner 018. Repeat a passage and check that progress stays fixed. Inspect the splits, then end with a second runner still unfinished. |
| Connection recovery | During a live race, disconnect one browser camera and record a few development crossings and a photo. Refresh the camera, resume the connection, and check the queue, last sync, and monitoring interruptions. Open History after ending the race. |
| Android entrance | Choose Camera or Race Controller immediately. |
| Android Camera | Inspect code, QR, Copy Link, and Share Link. Simulate connection. Suggest, adjust, and confirm the line. Toggle simulated capture with the demo start/end controls. |
| Android Race Controller | Try code entry and the camera QR scan simulation. Confirm simulated camera calibration, select a distance and format, and start a race. Access history from the header. |
| Demo race dashboard and results | Start from the dashboard and follow laps and provisional places there. End the race to open a separate page with the final elapsed time, finishers, and snapshots. Open a photo to review the full demo image or correct the chest number, then return to the dashboard or reopen the results from History. |
| Device settings | Open **Camera connected** in the controller. Disconnect when idle and try pairing again to see the reconnect state. History remains available after pairing. The disconnect action is disabled during a race. |

Try a 1600 m lap race on a 400 m track with four required crossings. The first detected crossing arrives a few seconds after Start. At four crossings the runner can receive a finishing position. Change the crossing count to review a course with a partial first lap. A missing number is displayed as **Unknown** with a review flag and temporary runner ID.

The simulated browser QR is shown at `?connect=1&demo=1` on the Vite development server. The Android debug preview with no API endpoint still demonstrates both directions of QR pairing. The standard **Type Code** flow uses the real API in the browser and in Android builds configured for Django. The browser requests a numeric keyboard where the OS allows it. Both evidence screens display the complete supplied fixture, with its original aspect ratio and colours.

See the [before-and-after captures](ui-review/README.md).
