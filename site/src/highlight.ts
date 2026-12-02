// Colours the code blocks on our own pages when they're built (api-0004
// D3): highlight.js marks each token with a class, and type.css gives the
// classes tokens.css's six code roles, as each reference's tool does. No
// script runs in the reader's browser, and no style is inline.

import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import python from "highlight.js/lib/languages/python";
import typescript from "highlight.js/lib/languages/typescript";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("python", python);
hljs.registerLanguage("typescript", typescript);
hljs.registerAliases(["sh", "shell"], { languageName: "bash" });
hljs.registerAliases(["ts"], { languageName: "typescript" });
hljs.registerAliases(["js"], { languageName: "javascript" });

// Languages whose punctuation highlight.js leaves unmarked. A shell command's
// isn't punctuation (sagamento@0.1.0), so it stays text.
const PUNCTUATED = new Set(["javascript", "json", "python", "typescript"]);
// An escaped character (&lt;) is one, and is matched before its & and ;.
const PUNCTUATION = /&(?:lt|gt|amp|quot|#x27);|[{}()[\]:;,.=|&*?!+\-/%~^]/g;

/** A fenced block's code as coloured HTML; a block must name a language this knows. */
export function highlight(code: string, language: string): string {
  const grammar = hljs.getLanguage(language);
  if (!grammar) throw new Error(`a code block in "${language || "no language"}": name one of ${hljs.listLanguages().join(", ")} or an alias`);
  const html = hljs.highlight(code, { language, ignoreIllegals: false }).value;
  return PUNCTUATED.has((grammar.name ?? "").toLowerCase()) ? punctuate(html) : html;
}

/** Marks the punctuation highlight.js left as plain text, outside every token it marked. */
export function punctuate(html: string): string {
  let depth = 0;
  return html
    .split(/(<\/?span[^>]*>)/)
    .map((part) => {
      if (part.startsWith("<span")) depth++;
      else if (part === "</span>") depth--;
      else if (depth === 0) return part.replace(PUNCTUATION, (p) => `<span class="hljs-punctuation">${p}</span>`);
      return part;
    })
    .join("");
}
