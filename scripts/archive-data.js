"use strict";

const path = require("node:path");

function deriveMetadata(filePath) {
  const parts = filePath.split("/");
  const name = path.posix.basename(filePath);
  const filename = name.replace(/\.pdf$/i, "").replace(/\s+/g, " ").trim();
  const levelMatch = filePath.match(/(?:^|\/)level\s*(\d{3})(?:\/|$)/i);
  const semesterMatch = filePath.match(/(?:^|\/)(?:sem|semester)\s*(\d+)(?:\/|$)/i);
  const yearMatch = filePath.match(/\b((?:19|20)\d{2})\b/);
  const course = filename
    .replace(/\b(?:19|20)\d{2}\b/g, " ")
    .replace(/\b(?:level|lv)\s*\d{3}\b/gi, " ")
    .replace(/\b(?:sem|semester)\s*\d+\b/gi, " ")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return {
    university: parts[0] || "Unknown",
    level: levelMatch ? `Level ${levelMatch[1]}` : "",
    semester: semesterMatch ? `Semester ${semesterMatch[1]}` : "",
    course: course || filename || name,
    year: yearMatch ? yearMatch[1] : ""
  };
}

function splitPagesIntoChunks(pages, maxChars = 16000) {
  if (!Number.isInteger(maxChars) || maxChars < 1000) {
    throw new Error("The archive chunk size must be at least 1000 characters.");
  }
  const parts = [];
  for (const page of pages) {
    if (!page || !Number.isInteger(page.page) || page.page < 1 ||
        typeof page.text !== "string") {
      throw new Error("The OCR cache contains an invalid page.");
    }
    let start = 0;
    while (start < page.text.length) {
      let end = Math.min(start + maxChars, page.text.length);
      if (end < page.text.length) {
        const lineBreak = page.text.lastIndexOf("\n", end);
        if (lineBreak > start + Math.floor(maxChars / 2)) end = lineBreak + 1;
      }
      parts.push({ page: page.page, text: page.text.slice(start, end) });
      start = end;
    }
  }

  const chunks = [];
  let current = [];
  let currentChars = 0;
  for (const part of parts) {
    const cost = part.text.length + 24;
    if (current.length && currentChars + cost > maxChars) {
      chunks.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(part);
    currentChars += cost;
  }
  if (current.length) chunks.push(current);
  return chunks.map((chunk) => ({
    pages: chunk,
    text: chunk.map((page) => `[Page ${page.page}]\n${page.text}`).join("\n\n")
  }));
}

function parseArchiveQuestions(content) {
  const fenced = content.match(/^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/i);
  let parsed;
  try {
    parsed = JSON.parse(fenced ? fenced[1] : content);
  } catch {
    return null;
  }
  if (!parsed || !Array.isArray(parsed.questions) || parsed.questions.length > 100) return null;

  const questions = [];
  for (const item of parsed.questions) {
    if (!item || typeof item.question !== "string" || !item.question.trim() ||
        typeof item.answer !== "string" || !item.answer.trim()) {
      return null;
    }
    questions.push({
      question: item.question.trim().slice(0, 4000),
      answer: item.answer.trim().slice(0, 8000),
      keyPoints: Array.isArray(item.keyPoints)
        ? item.keyPoints.filter((point) => typeof point === "string" && point.trim())
          .slice(0, 12).map((point) => point.trim().slice(0, 500))
        : [],
      pages: Array.isArray(item.pages)
        ? [...new Set(item.pages.filter((page) => Number.isInteger(page) && page >= 1 && page <= 200))]
          .slice(0, 20)
        : []
    });
  }
  return questions;
}

function normalizeQuestion(question) {
  return question.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function mergeQuestions(existing, incoming) {
  const merged = existing.map((item) => ({
    ...item,
    keyPoints: [...item.keyPoints],
    pages: [...item.pages]
  }));
  const indexes = new Map(merged.map((item, index) => [normalizeQuestion(item.question), index]));
  for (const item of incoming) {
    const key = normalizeQuestion(item.question);
    const existingIndex = indexes.get(key);
    if (existingIndex === undefined) {
      indexes.set(key, merged.length);
      merged.push(item);
      continue;
    }
    const duplicate = merged[existingIndex];
    duplicate.pages = [...new Set([...duplicate.pages, ...item.pages])].sort((a, b) => a - b);
    if (item.answer.length > duplicate.answer.length) duplicate.answer = item.answer;
    duplicate.keyPoints = [...new Set([...duplicate.keyPoints, ...item.keyPoints])].slice(0, 12);
  }
  return merged.map((item, index) => ({ id: `Q${index + 1}`, ...item }));
}

function questionsPreview(questions, limit = 5) {
  return questions.slice(0, limit).map((item) => ({
    id: item.id,
    snippet: item.question.slice(0, 200)
  }));
}

module.exports = {
  deriveMetadata,
  mergeQuestions,
  parseArchiveQuestions,
  questionsPreview,
  splitPagesIntoChunks
};
