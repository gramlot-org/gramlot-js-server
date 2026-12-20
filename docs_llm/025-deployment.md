# 025 · Deployment

Document ID: **GN-125**. [Expanded version](../docs/025-deployment.md).

<a id="gn-125-005"></a>

## 005 · Behind a reverse proxy with a mount prefix

Block ID: **GN-125-005**.

For Node behind a TLS terminator, set `GRAMLOT_TRUSTED_PROXY` before
starting the listener. Set it to the exact IP address of the immediate
TCP peer as Node sees it, for example `127.0.0.1` for a local nginx proxy.
An invalid IP prevents startup. Leave it unset for direct HTTP.
Restrict backend access to the trusted proxy. Every process connecting
from that address shares its trust.

For WebSocket upgrades only, Node accepts one `X-Forwarded-Proto` value
(`http` or `https`) from that peer. The proxy must overwrite the header,
preserve the public Host including any non-default port, and pass the
browser Origin unchanged. Remove any HTTP Origin rewrite in the same
rollout. Keep the public host allowlist. Missing or untrusted forwarding
information leaves the request on HTTP. The exact Origin and page owner
checks still apply. Bun is unchanged.

Start with `mountPath: '/app'`; the adapter serves under `/app/` and removes the
prefix itself; the front forwards the path unchanged.

```nginx
location /app/ {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $http_host;
}
location = /app/gramlot/store {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Browser and adapter see the same paths (`/app/`, `/app/assets/gramlot.js`, …).
`proxy_pass …:8080/;` (with a URI) removes `/app/` and answers 404 on every request.
`server/test/browser-host.mjs` serves `/app` with no front.
No front: bind `hostname`.

<a id="gn-125-010"></a>

## 010 · Static assets

Block ID: **GN-125-010**.

Served by the adapter: the runtime (read once from the core's `dist/gramlot.js`),
every file of `/themes/` of the installed core (the base theme of every page), `.css` and `.js` below the pages folder,
the files of `assets`, the bootstrap HTML. Everything else: front server or
application. A `Page.css` URL outside these gets the prefix and is requested
from the front.

<a id="gn-125-015"></a>

## 015 · Security notes

Block ID: **GN-125-015**.

- Pages folder = trusted code run by the server process.
- Never served: READMEs, other extensions, symlinks and `..` leaving the folder.
- Page modules and stylesheets are public (the adapter answers a GET of every `.js`
  and `.css` below the folder; the browser imports only `foo_aux.js`): no keys,
  queries or data access in the pages folder.
- CSP: strict with named logic only; permissive with inline code.
- Identity: each browser owns its pages by the cookie `gramlot_owner`; `ownerForRequest` derives the owner from the session.
- No body size limit in the adapter: set it in the proxy (nginx `client_max_body_size`, 413);
  `pageTtl`, `maxPages` bound the registry.
- 500 responses carry a fixed text; the error goes to `onError`.

<a id="gn-125-020"></a>

## 020 · Production checklist

Block ID: **GN-125-020**.

Node 22+ or Bun with the core and the adapter installed from npm;
`pages` = deployed folder only (the template `serve.mjs` of `npm create @gramlot` is for
development: it serves the folder `pages`; deploy the `npm run build` output or a folder of pages only); `mountPath` = prefix of the front location,
`proxy_pass` without URI; CSP profile set; `ownerForRequest` from the session;
`onError` logged; other assets in `assets` or on the front;
process manager, restart on page changes.
