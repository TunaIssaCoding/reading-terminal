# Reading Terminal design review

[Download the interactive review](https://raw.githubusercontent.com/TunaIssaCoding/reading-terminal/preview/reading-experiments/preview/Reading-Terminal.html) and open the saved HTML file in a browser. If your browser displays source, use **Save Link As** on the download link.

Choose **Try all ten together** for the complete app. Select a numbered experiment for a matched comparison. **Try this version** opens the relevant part of the app. The phone width option changes the layout, while mouse and touch still follow the input device you use.

Each version has its own fictional library edits in browser storage. Dated thoughts, Revisit and passage connections are local prototypes. They do not sync to GitHub or appear in the existing backup format.

## Captured comparisons

The left column shows the original app with the same sample content. The middle column enables only the named change. The right column enables all ten. The first row shows the desktop reader. The remaining views use a 390 px phone layout.

### 1. Silent highlighting

| Original | Only this change | All ten |
| --- | --- | --- |
| ![Original](shots/1-base.png) | ![Silent highlighting](shots/1-1.png) | ![Combined](shots/1-all.png) |

### 2. Return to reading

| Original | Only this change | All ten |
| --- | --- | --- |
| ![Original](shots/2-base.png) | ![Return to reading](shots/2-2.png) | ![Combined](shots/2-all.png) |

### 3. Collapsible annotations

| Original | Only this change | All ten |
| --- | --- | --- |
| ![Original](shots/3-base.png) | ![Collapsible annotations](shots/3-3.png) | ![Combined](shots/3-all.png) |

### 4. Dated thoughts

| Original | Only this change | All ten |
| --- | --- | --- |
| ![Original](shots/4-base.png) | ![Dated thoughts](shots/4-4.png) | ![Combined](shots/4-all.png) |

### 5. My writing

| Original | Only this change | All ten |
| --- | --- | --- |
| ![Original](shots/5-base.png) | ![My writing](shots/5-5.png) | ![Combined](shots/5-all.png) |

### 6. Revisit

| Original | Only this change | All ten |
| --- | --- | --- |
| ![Original](shots/6-base.png) | ![Revisit](shots/6-6.png) | ![Combined](shots/6-all.png) |

### 7. End reflections

| Original | Only this change | All ten |
| --- | --- | --- |
| ![Original](shots/7-base.png) | ![End reflections](shots/7-7.png) | ![Combined](shots/7-all.png) |

### 8. Rediscovery

| Original | Only this change | All ten |
| --- | --- | --- |
| ![Original](shots/8-base.png) | ![Rediscovery](shots/8-8.png) | ![Combined](shots/8-all.png) |

### 9. Quiet reading

| Original | Only this change | All ten |
| --- | --- | --- |
| ![Original](shots/9-base.png) | ![Quiet reading](shots/9-9.png) | ![Combined](shots/9-all.png) |

### 10. Connected passages

| Original | Only this change | All ten |
| --- | --- | --- |
| ![Original](shots/10-base.png) | ![Connected passages](shots/10-10.png) | ![Combined](shots/10-all.png) |

## Run from source

Serve the repository root on port 8811 and open [the review](http://127.0.0.1:8811/preview/). The app accepts `?preview=base`, `?preview=1` through `?preview=10`, or `?preview=all`. Without a preview parameter it uses the regular app.

To regenerate the comparisons and the portable HTML, install Playwright, Chromium, WebKit and esbuild, then run these commands from the repository root with the server running.

```sh
node preview/capture.mjs
node preview/build.mjs preview/Reading-Terminal.html
node preview/verify.mjs chromium
node preview/verify.mjs webkit
```
