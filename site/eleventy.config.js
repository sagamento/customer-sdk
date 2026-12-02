// eleventy.config.js — the pages of developer.sagamento.com (platform ADR
// 0089 D5; api-0004; api-0006). src/build.ts runs Eleventy twice per
// release: once for the release's permanent tree, /releases/<version>/, and
// once for the latest addresses at the root. Both get the globals `site` and
// `reference` from build.ts.

import markdownIt from "markdown-it";
import { fence } from "./src/fences.ts";
import { highlight } from "./src/highlight.ts";

export default function (eleventyConfig) {
  const md = markdownIt({ html: true, typographer: true });
  // A code block is coloured when it's built, and marked with the languages
  // it shows for (src/fences.ts): the language switch does the rest.
  md.renderer.rules.fence = (tokens, index) => {
    const token = tokens[index];
    const { grammar, languages } = fence(token.info);
    const only = languages.length > 0 ? ` data-for="${languages.join(" ")}"` : "";
    return `<pre${only}><code>${highlight(token.content, grammar)}</code></pre>\n`;
  };
  eleventyConfig.setLibrary("md", md);
  // The guides in the menu, in their own order.
  eleventyConfig.addCollection("guides", (api) => api.getFilteredByTag("guide").sort((a, b) => a.data.order - b.data.order));

  return {
    dir: { includes: "_includes" },
    markdownTemplateEngine: "njk",
    htmlTemplateEngine: "njk",
    templateFormats: ["md", "njk"],
  };
}
