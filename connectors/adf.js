// Atlassian Document Format helpers.
//
// Jira Cloud REST v3 takes rich text as ADF documents, not strings. This module converts the
// three formats the Jira tools accept — "markdown", "text" and raw "adf" — into a valid doc node.

const ESCAPE_OPEN = "\uE000";
const ESCAPE_CLOSE = "\uE001";
const ESCAPABLE = /\\([\\`*_{}[\]()#+\-.!~>|])/g;
const UNMASK = /\uE000(\d+)\uE001/g;

const HEADING = /^(#{1,6})\s+(.*)$/;
const FENCE = /^(```|~~~)\s*([\w+#-]*)\s*$/;
const RULE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const BLOCKQUOTE = /^\s{0,3}>\s?(.*)$/;
const LIST_ITEM = /^(\s*)(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/;
const TABLE_DELIMITER = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

// Ordered by precedence: code spans win over every other mark, bold is tested before italic so
// that "**x**" is not read as an empty italic wrapping "*x*".
const INLINE_PATTERNS = [
  { regex: /`([^`\n]+)`/, kind: "code" },
  { regex: /\*\*([\s\S]+?)\*\*/, kind: "mark", mark: "strong" },
  { regex: /__([\s\S]+?)__/, kind: "mark", mark: "strong" },
  { regex: /~~([\s\S]+?)~~/, kind: "mark", mark: "strike" },
  { regex: /(?<![\w*])\*(?!\s)([\s\S]+?)(?<!\s)\*(?![\w*])/, kind: "mark", mark: "em" },
  { regex: /(?<![\w_])_(?!\s)([\s\S]+?)(?<!\s)_(?![\w_])/, kind: "mark", mark: "em" },
  { regex: /\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"[^"]*")?\s*\)/, kind: "link" },
  { regex: /(?<![\w@./])((?:https?:\/\/|www\.)[^\s<>()[\]]*[^\s<>()[\].,;:!?'"])/, kind: "autolink" }
];

function maskEscapes(text, store) {
  return text.replace(ESCAPABLE, (_match, character) => {
    store.push(character);
    return `${ESCAPE_OPEN}${store.length - 1}${ESCAPE_CLOSE}`;
  });
}

function unmaskEscapes(text, store) {
  return text.replace(UNMASK, (_match, index) => store[Number(index)] ?? "");
}

function textNode(text, marks, store) {
  const unmasked = unmaskEscapes(text, store);
  if (!unmasked) {
    return null;
  }

  const node = { type: "text", text: unmasked };
  if (marks.length > 0) {
    node.marks = marks.map((mark) => ({ ...mark }));
  }

  return node;
}

function withMark(marks, mark) {
  return marks.some((candidate) => candidate.type === mark.type) ? marks : [...marks, mark];
}

function findEarliestInlineMatch(text) {
  let earliest = null;
  for (const pattern of INLINE_PATTERNS) {
    const match = pattern.regex.exec(text);
    if (match && (earliest === null || match.index < earliest.match.index)) {
      earliest = { pattern, match };
    }
  }

  return earliest;
}

// Splits a run of text on hard line breaks so that a single newline inside a paragraph survives
// as an ADF hardBreak instead of collapsing into a space.
function pushPlainText(nodes, text, marks, store) {
  const segments = text.split("\n");
  segments.forEach((segment, index) => {
    if (index > 0) {
      nodes.push({ type: "hardBreak" });
    }
    const node = textNode(segment, marks, store);
    if (node) {
      nodes.push(node);
    }
  });
}

function parseInline(text, marks, store) {
  const nodes = [];
  let remaining = text;

  while (remaining.length > 0) {
    const found = findEarliestInlineMatch(remaining);
    if (!found) {
      pushPlainText(nodes, remaining, marks, store);
      break;
    }

    const { pattern, match } = found;
    if (match.index > 0) {
      pushPlainText(nodes, remaining.slice(0, match.index), marks, store);
    }

    if (pattern.kind === "code") {
      const node = textNode(match[1], withMark(marks, { type: "code" }), store);
      if (node) {
        nodes.push(node);
      }
    } else if (pattern.kind === "link") {
      const href = unmaskEscapes(match[2], store);
      const label = match[1] || match[2];
      nodes.push(...parseInline(label, withMark(marks, { type: "link", attrs: { href } }), store));
    } else if (pattern.kind === "autolink") {
      const raw = unmaskEscapes(match[1], store);
      const href = raw.startsWith("www.") ? `https://${raw}` : raw;
      const node = textNode(match[1], withMark(marks, { type: "link", attrs: { href } }), store);
      if (node) {
        nodes.push(node);
      }
    } else {
      nodes.push(...parseInline(match[1], withMark(marks, { type: pattern.mark }), store));
    }

    remaining = remaining.slice(match.index + match[0].length);
  }

  return nodes;
}

function paragraph(text, store) {
  return { type: "paragraph", content: parseInline(text, [], store) };
}

function isBlankLine(line) {
  return line.trim() === "";
}

function startsNewBlock(line) {
  return (
    isBlankLine(line) ||
    HEADING.test(line) ||
    FENCE.test(line) ||
    RULE.test(line) ||
    BLOCKQUOTE.test(line) ||
    LIST_ITEM.test(line)
  );
}

function splitTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function tableCell(type, text, store) {
  return { type, attrs: { colspan: 1, rowspan: 1 }, content: [paragraph(text, store)] };
}

function parseTable(lines, startIndex, store) {
  const header = splitTableRow(lines[startIndex]);
  const rows = [
    { type: "tableRow", content: header.map((cell) => tableCell("tableHeader", cell, store)) }
  ];

  let index = startIndex + 2;
  while (index < lines.length && lines[index].includes("|") && !isBlankLine(lines[index])) {
    const cells = splitTableRow(lines[index]);
    // Pad or trim so every row matches the header width; Jira rejects ragged tables.
    const normalized = Array.from({ length: header.length }, (_unused, column) => cells[column] ?? "");
    rows.push({ type: "tableRow", content: normalized.map((cell) => tableCell("tableCell", cell, store)) });
    index += 1;
  }

  return {
    node: { type: "table", attrs: { isNumberColumnEnabled: false, layout: "default" }, content: rows },
    nextIndex: index
  };
}

function parseList(lines, startIndex, store) {
  const first = LIST_ITEM.exec(lines[startIndex]);
  const baseIndent = first[1].length;
  const ordered = Boolean(first[3]);
  const items = [];

  let index = startIndex;
  while (index < lines.length) {
    const match = LIST_ITEM.exec(lines[index]);
    if (!match || match[1].length < baseIndent) {
      break;
    }

    // A more-indented marker belongs to the current item and is handled by the recursive call
    // on that item's own lines, so stop this level rather than flattening the nesting.
    if (match[1].length > baseIndent) {
      break;
    }

    if (Boolean(match[3]) !== ordered) {
      break;
    }

    const itemLines = [match[4]];
    index += 1;
    while (index < lines.length) {
      const line = lines[index];
      if (isBlankLine(line)) {
        // A blank line ends the list unless the next line continues this item's indented block.
        const next = lines[index + 1];
        if (next === undefined || (next.search(/\S/) <= baseIndent && !isBlankLine(next))) {
          break;
        }
        itemLines.push("");
        index += 1;
        continue;
      }

      const indent = line.search(/\S/);
      const continuation = LIST_ITEM.exec(line);
      if (continuation && continuation[1].length <= baseIndent) {
        break;
      }
      if (indent <= baseIndent && !continuation) {
        break;
      }

      itemLines.push(line.slice(Math.min(indent, baseIndent + 2)));
      index += 1;
    }

    const content = parseBlocks(itemLines, store);
    items.push({
      type: "listItem",
      content: content.length > 0 ? content : [{ type: "paragraph", content: [] }]
    });
  }

  const node = ordered
    ? { type: "orderedList", attrs: { order: Number(first[3]) || 1 }, content: items }
    : { type: "bulletList", content: items };

  return { node, nextIndex: index };
}

function parseBlocks(lines, store) {
  const blocks = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (isBlankLine(line)) {
      index += 1;
      continue;
    }

    const fence = FENCE.exec(line.trim());
    if (fence) {
      const codeLines = [];
      index += 1;
      while (index < lines.length && lines[index].trim() !== fence[1]) {
        codeLines.push(lines[index]);
        index += 1;
      }
      index += 1; // consume the closing fence
      const node = { type: "codeBlock", content: [] };
      if (fence[2]) {
        node.attrs = { language: fence[2] };
      }
      const text = unmaskEscapes(codeLines.join("\n"), store);
      if (text) {
        node.content = [{ type: "text", text }];
      }
      blocks.push(node);
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({
        type: "heading",
        attrs: { level: heading[1].length },
        content: parseInline(heading[2].trim(), [], store)
      });
      index += 1;
      continue;
    }

    if (RULE.test(line)) {
      blocks.push({ type: "rule" });
      index += 1;
      continue;
    }

    if (BLOCKQUOTE.test(line)) {
      const quoteLines = [];
      while (index < lines.length && BLOCKQUOTE.test(lines[index])) {
        quoteLines.push(BLOCKQUOTE.exec(lines[index])[1]);
        index += 1;
      }
      const content = parseBlocks(quoteLines, store);
      blocks.push({
        type: "blockquote",
        content: content.length > 0 ? content : [{ type: "paragraph", content: [] }]
      });
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const { node, nextIndex } = parseList(lines, index, store);
      blocks.push(node);
      index = nextIndex;
      continue;
    }

    if (line.includes("|") && index + 1 < lines.length && TABLE_DELIMITER.test(lines[index + 1])) {
      const { node, nextIndex } = parseTable(lines, index, store);
      blocks.push(node);
      index = nextIndex;
      continue;
    }

    const paragraphLines = [line];
    index += 1;
    while (index < lines.length && !startsNewBlock(lines[index])) {
      paragraphLines.push(lines[index]);
      index += 1;
    }
    blocks.push(paragraph(paragraphLines.join("\n").trim(), store));
  }

  return blocks;
}

function emptyDocument() {
  return { type: "doc", version: 1, content: [{ type: "paragraph", content: [] }] };
}

/**
 * Converts a markdown string into an ADF document. Supports headings, bold/italic/strike/code
 * marks, links and bare URLs, bullet and numbered lists (including nesting), fenced code blocks,
 * blockquotes, horizontal rules and GitHub-style tables.
 */
export function markdownToAdf(markdown) {
  const raw = String(markdown ?? "").replace(/\r\n/g, "\n").replace(/\t/g, "    ");
  if (!raw.trim()) {
    throw new Error("Text content must be a non-empty string.");
  }

  const store = [];
  const content = parseBlocks(maskEscapes(raw, store).split("\n"), store);

  return content.length > 0 ? { type: "doc", version: 1, content } : emptyDocument();
}

/** Wraps plain text as ADF verbatim: blank-line separated paragraphs, no markdown interpretation. */
export function textToAdf(text) {
  const normalized = String(text ?? "").replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    throw new Error("Text content must be a non-empty string.");
  }

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const content = [];
      block.split("\n").forEach((line, lineIndex) => {
        if (lineIndex > 0) {
          content.push({ type: "hardBreak" });
        }
        if (line) {
          content.push({ type: "text", text: line });
        }
      });
      return { type: "paragraph", content };
    });

  return {
    type: "doc",
    version: 1,
    content: paragraphs.length > 0 ? paragraphs : [{ type: "paragraph", content: [] }]
  };
}

function parseAdfDocument(value) {
  const document = typeof value === "string" ? JSON.parse(value) : value;
  if (!document || typeof document !== "object" || Array.isArray(document)) {
    throw new Error('description_format "adf" requires an ADF document object.');
  }
  if (document.type !== "doc") {
    throw new Error('An ADF document must have type "doc".');
  }
  if (!Array.isArray(document.content)) {
    throw new Error("An ADF document must have a content array.");
  }

  return { ...document, version: document.version ?? 1 };
}

export const RICH_TEXT_FORMATS = ["markdown", "adf", "text"];

/**
 * Builds an ADF document from a value in one of the supported formats.
 * "markdown" (default) converts, "text" preserves the string verbatim, "adf" passes a document
 * object (or its JSON string) straight through after validation.
 */
export function toAdf(value, format = "markdown") {
  const normalizedFormat = String(format ?? "markdown").trim().toLowerCase();
  if (!RICH_TEXT_FORMATS.includes(normalizedFormat)) {
    throw new Error(`Unsupported format "${format}". Use one of: ${RICH_TEXT_FORMATS.join(", ")}.`);
  }

  if (normalizedFormat === "adf") {
    return parseAdfDocument(value);
  }
  if (normalizedFormat === "text") {
    return textToAdf(value);
  }

  return markdownToAdf(value);
}

/** Renders an ADF document back to readable plain text, for compact tool output. */
export function adfToText(node) {
  if (!node || typeof node !== "object") {
    return "";
  }

  if (node.type === "text") {
    return String(node.text ?? "");
  }
  if (node.type === "hardBreak") {
    return "\n";
  }
  if (node.type === "rule") {
    return "\n---\n";
  }
  if (node.type === "mention") {
    return String(node.attrs?.text ?? "");
  }
  if (node.type === "emoji") {
    return String(node.attrs?.shortName ?? "");
  }

  const children = Array.isArray(node.content) ? node.content.map(adfToText) : [];

  if (node.type === "listItem") {
    return `- ${children.join("").trim()}`;
  }
  if (node.type === "heading") {
    return `${"#".repeat(node.attrs?.level ?? 1)} ${children.join("")}`;
  }
  if (["paragraph", "codeBlock", "blockquote", "bulletList", "orderedList", "tableRow"].includes(node.type)) {
    return `${children.join(node.type === "tableRow" ? " | " : "")}\n`;
  }

  return children.join("");
}
