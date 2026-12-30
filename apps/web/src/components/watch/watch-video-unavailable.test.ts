import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WatchVideoUnavailable } from "./watch-video-unavailable";

describe("WatchVideoUnavailable", () => {
  it("escapes provider messages and titles for unavailable and blocked outcomes", () => {
    for (const blocked of [false, true]) {
      const markup = renderToStaticMarkup(
        createElement(WatchVideoUnavailable, {
          title: "<img src=x onerror=alert(1)>",
          message: "<script>alert('provider')</script>",
          watchHref: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          blocked,
        }),
      );

      expect(markup).toContain("&lt;img src=x onerror=alert(1)&gt;");
      expect(markup).toContain(
        "&lt;script&gt;alert(&#x27;provider&#x27;)&lt;/script&gt;",
      );
      expect(markup).not.toContain("<img src=x");
      expect(markup).not.toContain("<script>");
      expect(markup).toContain("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
      expect(markup).toContain(blocked ? "Blocked" : "Unavailable");
    }
  });
});
