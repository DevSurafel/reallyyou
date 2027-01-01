# @reallyyou/widget

The "Verify with ReallyYou" button. A custom element with no dependencies. Apache-2.0.

```html
<script type="module" src="/reallyyou-widget.js"></script>
<reallyyou-verify start="/api/orders/7/verify" contact="Abel"></reallyyou-verify>
```

Your server provides `POST {start}` and `GET {start}/{id}`, both returning `{ id, status, expiresAt }`: exactly what `Verifier.start` and `Verifier.get` in [`@reallyyou/server`](../server) return.

If the details on your page change, call `element.reset()`, so that an old green tick never stands beside new details. Changing the `start` attribute does the same.

The element fires `reallyyou-result` with `{ id, status }`. **Use it only to update the page.** Anyone can fake a browser event. Your server must call `verifier.consume(...)` before it acts.
