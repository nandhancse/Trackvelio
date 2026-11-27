# TrackVelio frontend review

The website and Compose preview share a monochrome palette, Barlow ExtraBold Italic branding, sans-serif controls, and tabular timing. The spacing scale is 4, 8, 12, 16, 24 and 32 px on web or dp on Android. Corners run from 8 for small elements to 12 for controls, 16 for cards, 20 for panels and 24 for dialogs. Web tokens are in `index.css` and Compose tokens are in `TrackTheme.kt`. Common actions have a 48 px or dp baseline touch target. Screen and control transitions take about 180 ms and follow the platform motion settings.

| Entry | Flow to review |
| --- | --- |
| Website | Split hero, How it works, illustrative results, final Connect Camera action, and footer. Check the same page on a narrow phone and a laptop. |
| Web connection modal | Open from either Connect Camera button or `?connect=1`. Use **Type Code** or **Scan QR Code**. Try a partial code, a wrong code with a leading zero, the demo code `482731`, and closing while confirmation is pending. |
| Android entrance | Choose Camera or Race Controller immediately. |
| Android Camera | Inspect code, QR, Copy Link, and Share Link. Simulate connection. Suggest, adjust, and confirm the line. Toggle simulated capture with the demo start/end controls. |
| Android Race Controller | Try code entry and the camera QR scan simulation. Confirm simulated camera calibration, select a distance and format, and start a race. Access history from the header. |
| Race dashboard and results | Start from the dashboard and follow laps and provisional places there. End the race to open a separate page with the final elapsed time, finishers, and snapshots. Open a photo to review the full demo image or correct the chest number, then return to the dashboard or reopen the results from History. |
| Device settings | Open **Camera connected** in the controller. Disconnect when idle and try pairing again to see the reconnect state. History remains available after pairing. The disconnect action is disabled during a race. |

Try a 1600 m lap race on a 400 m track with four required crossings. The first detected crossing arrives a few seconds after Start. At four crossings the runner can receive a finishing position. Change the crossing count to review a course with a partial first lap. A missing number is displayed as **Unknown** with a review flag and temporary runner ID.

The browser displays its own QR for Camera mode to scan. The native Race Controller scans the QR displayed by Camera mode. The interaction is simulated on the Vite development server and in Android debug builds. Release builds leave pairing unavailable pending a real transport. The browser requests a numeric keyboard where the OS allows it. Both evidence screens display the complete supplied fixture, with its original aspect ratio and colours.

See the [before-and-after captures](ui-review/README.md).
