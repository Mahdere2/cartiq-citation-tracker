# Security policy

Please report security issues privately to **security@cartiq.net**, not in a public issue. Include what you found, how to reproduce it, and the version or commit you tested. We aim to acknowledge reports within three working days.

Relevant issues include anything that would let a web page loaded during a run read local files, reach the DevTools endpoint, or run code outside the page, and anything that would expose the remote-debugging port beyond the local machine.

Operational notes:

- The Chrome DevTools Protocol grants full control of the browser it is attached to. Run Chrome with a dedicated `--user-data-dir` and keep the debugging port bound to localhost.
- Do not attach the tracker to a browser profile that holds sensitive sessions you do not want automated.
