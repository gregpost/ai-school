import type { Lesson, TheorySection } from './types';

export interface ParsedTheoryLink {
  kind: 'topic' | 'topic-query';
  target: string;
  label: string;
}

export type TheorySegment =
  | { type: 'text'; text: string }
  | { type: 'link'; link: ParsedTheoryLink };

const EXPLICIT_LINK_RE = /\[\[(topic|topic-query):([^|\]]+?)\|([^\]]+?)\]\]/g;

const STOPWORDS = new Set([
  'основы',
  'базовый',
  'базовая',
  'базовые',
  'введение',
  'задачи',
  'задача',
  'работа',
  'работы',
  'язык',
  'языка',
  'система',
  'системы',
  'урок',
  'тема',
  'темы',
  'курс',
  'курса',
  'пример',
  'примеры',
  'теория',
  'практика',
  'python',
  'linux',
  'embedded',
  'часть',
  'глава',
  'раздел',
  'через',
  'после',
  'между',
  'когда',
  'чтобы',
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findMatchingLesson(
  targetOrLabel: string,
  courseLessons: Lesson[],
  excludeLessonId?: string
): Lesson | undefined {
  const norm = targetOrLabel.trim().toLowerCase();
  if (!norm) return undefined;
  return (
    courseLessons.find((l) => l.id === targetOrLabel.trim()) ||
    courseLessons.find(
      (l) =>
        l.id !== excludeLessonId &&
        (l.title.trim().toLowerCase() === norm ||
          (l.shortTitle || '').trim().toLowerCase() === norm ||
          l.topic.trim().toLowerCase() === norm)
    )
  );
}

function buildAutoCandidates(siblings: Lesson[]): Array<{ lesson: Lesson; regex: RegExp; weight: number }> {
  const candidates: Array<{ lesson: Lesson; regex: RegExp; weight: number }> = [];

  for (const sibling of siblings) {
    const rawPhrases = [sibling.shortTitle || '', sibling.topic || '', sibling.title || '']
      .map((s) => s.trim())
      .filter((s) => s.length >= 3);

    const seenForSibling = new Set<string>();

    // Exact multi-word or single-word phrases from title/shortTitle/topic
    for (const phrase of rawPhrases) {
      const lower = phrase.toLowerCase();
      if (STOPWORDS.has(lower) || seenForSibling.has(lower)) continue;
      seenForSibling.add(lower);
      const pattern = new RegExp(
        `(?<![A-Za-zА-Яа-яЁё0-9_])${escapeRegExp(phrase)}(?![A-Za-zА-Яа-яЁё0-9_])`,
        'i'
      );
      candidates.push({ lesson: sibling, regex: pattern, weight: phrase.length + 20 });
    }

    // Individual technical tokens or inflected Russian stems from shortTitle/topic
    const tokenSource = `${sibling.shortTitle || ''} ${sibling.topic || ''}`;
    const tokens = tokenSource.match(/[A-Za-zА-Яа-яЁё0-9_+-]{3,}/g) || [];
    for (const rawTok of tokens) {
      const lower = rawTok.toLowerCase();
      if (STOPWORDS.has(lower) || seenForSibling.has(lower)) continue;

      const isCyrillic = /[а-яё]/i.test(lower);
      if (isCyrillic) {
        if (lower.length < 5) continue;
        const stemLen = lower.length >= 8 ? lower.length - 2 : lower.length - 1;
        const stem = lower.slice(0, Math.max(4, stemLen));
        if (seenForSibling.has(`stem:${stem}`)) continue;
        seenForSibling.add(`stem:${stem}`);
        const pattern = new RegExp(
          `(?<![А-Яа-яЁёA-Za-z0-9_])${escapeRegExp(stem)}[а-яё]{0,4}(?![А-Яа-яЁёA-Za-z0-9_])`,
          'i'
        );
        candidates.push({ lesson: sibling, regex: pattern, weight: stem.length });
      } else {
        if (lower.length < 3 || /^\d+$/.test(lower)) continue;
        seenForSibling.add(lower);
        const pattern = new RegExp(
          `(?<![A-Za-zА-Яа-яЁё0-9_])${escapeRegExp(rawTok)}(?![A-Za-zА-Яа-яЁё0-9_])`,
          'i'
        );
        candidates.push({ lesson: sibling, regex: pattern, weight: rawTok.length + 4 });
      }
    }
  }

  candidates.sort((a, b) => b.weight - a.weight);
  return candidates;
}

function autoLinkPlainText(
  text: string,
  siblings: Lesson[],
  usedLessonIds: Set<string>,
  maxTotalLinks: number
): TheorySegment[] {
  if (!text || siblings.length === 0 || usedLessonIds.size >= maxTotalLinks) {
    return text ? [{ type: 'text', text }] : [];
  }

  const candidates = buildAutoCandidates(siblings);
  if (candidates.length === 0) {
    return [{ type: 'text', text }];
  }

  // Split by inline backticks so we don't mutate inside `code` spans
  const parts = text.split(/(`[^`]+`)/g);
  const result: TheorySegment[] = [];

  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('`') && part.endsWith('`')) {
      result.push({ type: 'text', text: part });
      continue;
    }

    let cursor = 0;
    while (cursor < part.length && usedLessonIds.size < maxTotalLinks) {
      const slice = part.slice(cursor);
      let bestMatch: { index: number; matchedText: string; lesson: Lesson } | null = null;

      for (const cand of candidates) {
        if (usedLessonIds.has(cand.lesson.id)) continue;
        const m = cand.regex.exec(slice);
        if (!m || typeof m.index !== 'number') continue;
        if (
          !bestMatch ||
          m.index < bestMatch.index ||
          (m.index === bestMatch.index && m[0].length > bestMatch.matchedText.length)
        ) {
          bestMatch = {
            index: m.index,
            matchedText: m[0],
            lesson: cand.lesson,
          };
        }
      }

      if (!bestMatch) break;

      if (bestMatch.index > 0) {
        result.push({ type: 'text', text: slice.slice(0, bestMatch.index) });
      }
      usedLessonIds.add(bestMatch.lesson.id);
      result.push({
        type: 'link',
        link: {
          kind: 'topic',
          target: bestMatch.lesson.id,
          label: bestMatch.matchedText,
        },
      });
      cursor += bestMatch.index + bestMatch.matchedText.length;
    }

    if (cursor < part.length) {
      result.push({ type: 'text', text: part.slice(cursor) });
    }
  }

  return result;
}

export function parseTheoryBody(
  body: string,
  currentLessonId: string,
  courseLessons: Lesson[]
): TheorySegment[] {
  if (!body) return [];

  const siblings = courseLessons.filter((l) => l.id !== currentLessonId);
  EXPLICIT_LINK_RE.lastIndex = 0;
  const hasExplicitLinks = EXPLICIT_LINK_RE.test(body);
  EXPLICIT_LINK_RE.lastIndex = 0;

  if (!hasExplicitLinks) {
    const usedIds = new Set<string>();
    return autoLinkPlainText(body, siblings, usedIds, 3);
  }

  const segments: TheorySegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = EXPLICIT_LINK_RE.exec(body)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', text: body.slice(lastIndex, match.index) });
    }

    const rawKind = match[1] as 'topic' | 'topic-query';
    const rawTarget = match[2].trim();
    const rawLabel = match[3].trim();

    if (rawKind === 'topic') {
      const resolved = findMatchingLesson(rawTarget, courseLessons, currentLessonId) ||
        findMatchingLesson(rawLabel, courseLessons, currentLessonId);
      if (resolved && resolved.id !== currentLessonId) {
        segments.push({
          type: 'link',
          link: {
            kind: 'topic',
            target: resolved.id,
            label: rawLabel || resolved.shortTitle || resolved.title,
          },
        });
      } else {
        segments.push({
          type: 'link',
          link: {
            kind: 'topic-query',
            target: rawLabel || rawTarget,
            label: rawLabel || rawTarget,
          },
        });
      }
    } else {
      const resolved =
        findMatchingLesson(rawTarget, courseLessons, currentLessonId) ||
        findMatchingLesson(rawLabel, courseLessons, currentLessonId);
      if (resolved && resolved.id !== currentLessonId) {
        segments.push({
          type: 'link',
          link: {
            kind: 'topic',
            target: resolved.id,
            label: rawLabel || resolved.shortTitle || resolved.title,
          },
        });
      } else {
        segments.push({
          type: 'link',
          link: {
            kind: 'topic-query',
            target: rawTarget || rawLabel,
            label: rawLabel || rawTarget,
          },
        });
      }
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < body.length) {
    segments.push({ type: 'text', text: body.slice(lastIndex) });
  }

  return segments;
}

export function extractTheoryLinks(
  sections: TheorySection[],
  currentLessonId: string,
  courseLessons: Lesson[]
): ParsedTheoryLink[] {
  const links: ParsedTheoryLink[] = [];
  for (const sec of sections) {
    const segs = parseTheoryBody(sec.body, currentLessonId, courseLessons);
    for (const seg of segs) {
      if (seg.type === 'link') links.push(seg.link);
    }
  }
  return links;
}

export function appendQuestionBacklinkToLesson(
  sourceLesson: Lesson,
  newLesson: Lesson,
  question: string
): Lesson {
  const linkLabel = (newLesson.shortTitle || newLesson.title || 'Новая тема').replace(/\|/g, '/').replace(/\]\]/g, ')').slice(0, 60);
  const cleanQuestion = question.trim().replace(/\s+/g, ' ').slice(0, 140);
  const line = `- Вопрос: ${cleanQuestion} -> [[topic:${newLesson.id}|${linkLabel}]]`;

  const sectionHeading = 'Связанные вопросы по теории';
  const existingSections = Array.isArray(sourceLesson.theorySections)
    ? sourceLesson.theorySections.map((s) => ({ ...s }))
    : [];

  const idx = existingSections.findIndex((s) => s.heading === sectionHeading);
  if (idx >= 0) {
    const prevBody = existingSections[idx].body.trim();
    if (!prevBody.includes(`[[topic:${newLesson.id}|`)) {
      existingSections[idx] = {
        heading: sectionHeading,
        body: prevBody ? `${prevBody}\n${line}` : line,
      };
    }
  } else {
    if (existingSections.length >= 30 && existingSections.length > 0) {
      const last = existingSections[existingSections.length - 1];
      existingSections[existingSections.length - 1] = {
        ...last,
        body: `${last.body.trim()}\n\n${sectionHeading}:\n${line}`,
      };
    } else {
      existingSections.push({
        heading: sectionHeading,
        body: line,
      });
    }
  }

  return {
    ...sourceLesson,
    theorySections: existingSections,
    isGenerated: true,
  };
}

export function ensureParentLinkInLesson(newLesson: Lesson, sourceLesson: Lesson): Lesson {
  const tokenPrefix = `[[topic:${sourceLesson.id}|`;
  const alreadyHas = (newLesson.theorySections || []).some((s) =>
    (s.body || '').includes(tokenPrefix)
  );
  if (alreadyHas) return newLesson;

  const sourceLabel = (sourceLesson.shortTitle || sourceLesson.title || 'Исходная тема')
    .replace(/\|/g, '/')
    .replace(/\]\]/g, ')')
    .slice(0, 60);
  const refLine = `Связано с исходной темой курса: [[topic:${sourceLesson.id}|${sourceLabel}]].`;

  const sections = Array.isArray(newLesson.theorySections)
    ? newLesson.theorySections.map((s) => ({ ...s }))
    : [];

  if (sections.length > 0) {
    sections[0] = {
      ...sections[0],
      body: sections[0].body.trim()
        ? `${sections[0].body.trim()}\n\n${refLine}`
        : refLine,
    };
  } else {
    sections.push({
      heading: 'Контекст курса',
      body: refLine,
    });
  }

  return {
    ...newLesson,
    theorySections: sections,
  };
}
