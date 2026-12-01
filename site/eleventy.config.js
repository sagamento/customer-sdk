// eleventy.config.js — our own pages of developer.sagamento.com (platform
// ADR 0089 D5; api-0004). src/build.ts runs Eleventy twice per release: once
// for the release's permanent tree, /releases/<version>/, and once for the
// latest addresses at the root. Both get the global `site` from build.ts.

import markdownIt from "markdown-it";

export default function (eleventyConfig) {
  eleventyConfig.setLibrary("md", markdownIt({ html: true, typographer: true }));

  return {
    dir: { includes: "_includes" },
    markdownTemplateEngine: "njk",
    htmlTemplateEngine: "njk",
    templateFormats: ["md", "njk"],
  };
}
