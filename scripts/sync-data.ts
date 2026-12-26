import { createHash } from 'node:crypto';
import {
  access,
  mkdir,
  readdir,
  readFile,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import sharp from 'sharp';
import type {
  BaseDataset,
  BaseFactionTag,
  BaseOperator,
  BaseRoomType,
  BaseSkillEntry,
} from '../src/features/base/types.ts';
import {
  ALL_RECRUIT_TAG_SET,
  CLASS_TAGS,
} from '../src/features/recruit/constants.ts';
import type {
  OperatorClass,
  Rarity,
  RecruitDataset,
  RecruitOperator,
  RecruitTag,
} from '../src/features/recruit/types.ts';
import type {
  Operator,
  OperatorDataset,
} from '../src/features/roster/types.ts';

const WIKIRU_BASE_URL = 'https://arknights.wikiru.jp/';
const CHARACTER_LIST_URL = `${WIKIRU_BASE_URL}?%E3%82%AD%E3%83%A3%E3%83%A9%E3%82%AF%E3%82%BF%E3%83%BC%E4%B8%80%E8%A6%A7`;
const RECRUIT_PAGE_URL = `${WIKIRU_BASE_URL}?%E5%85%AC%E9%96%8B%E6%B1%82%E4%BA%BA`;
const BASE_SKILL_PAGE_URL = `${WIKIRU_BASE_URL}?%E5%9F%BA%E5%9C%B0%E3%82%B9%E3%82%AD%E3%83%AB`;
const GAMEDATA_REPO = 'ArknightsAssets/ArknightsGamedata';
const GAMEDATA_REF = 'master';
const GAMEDATA_BASE_PATH = 'jp/gamedata/excel';
const GAMEDATA_BASE_URL = `https://raw.githubusercontent.com/${GAMEDATA_REPO}/${GAMEDATA_REF}/${GAMEDATA_BASE_PATH}`;
const BUILDING_DATA_PATH = `${GAMEDATA_BASE_PATH}/building_data.json`;
const CHARACTER_TABLE_PATH = `${GAMEDATA_BASE_PATH}/character_table.json`;
const BUILDING_DATA_URL = `${GAMEDATA_BASE_URL}/building_data.json`;
const USER_AGENT =
  'arknights-utility-sync/1.0 (+https://github.com/yngyu/arknights-utility)';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const OPERATORS_OUTPUT_PATH = path.join(ROOT_DIR, 'public/data/operators.json');
const RECRUIT_OUTPUT_PATH = path.join(
  ROOT_DIR,
  'public/data/recruit-operators.json',
);
const BASE_OPERATORS_OUTPUT_PATH = path.join(
  ROOT_DIR,
  'public/data/base-operators.json',
);
const ICONS_OUTPUT_DIR = path.join(ROOT_DIR, 'public/img/operators');

const VALID_CLASSES = new Set<string>(CLASS_TAGS);
const CLASS_ORDER = new Map<string, number>(
  CLASS_TAGS.map((cls, idx) => [cls, idx]),
);

const forceIcons = process.argv.includes('--force-icons');
const skipIcons = process.argv.includes('--skip-icons');
const iconsOnly = process.argv.includes('--icons-only');

const DEFAULT_ICON_CACHE_BASE_URL = 'https://arknights-utility.pages.dev';
const ICON_CACHE_BASE_URL = (
  process.env.ICON_CACHE_BASE_URL ?? DEFAULT_ICON_CACHE_BASE_URL
).replace(/\/+$/, '');
const ICON_CACHE_CONCURRENCY = 16;

const DEFAULT_FETCH_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_FETCH_ATTEMPTS = 4;
const WIKIRU_PARSE_MAX_ATTEMPTS = 4;
const RETRYABLE_HTTP_STATUSES = new Set([
  408, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524,
]);

class HttpStatusError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;

  constructor(url: string, status: number, retryAfterMs: number | null) {
    super(`Failed to fetch ${url}: HTTP ${status}`);
    this.name = 'HttpStatusError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

class WikiruUnexpectedHtmlError extends Error {
  readonly isBotChallenge: boolean;

  constructor(message: string, html: string) {
    super(`${message} (${summarizeHtml(html)})`);
    this.name = 'WikiruUnexpectedHtmlError';
    this.isBotChallenge = isAntiBotChallengeHtml(html);
  }
}

function isAntiBotChallengeHtml(html: string): boolean {
  return (
    /<title[^>]*>\s*One moment, please\.\.\.\s*<\/title>/i.test(html) ||
    html.includes('Please wait while your request is being verified')
  );
}

function isWebpBuffer(buf: Buffer): boolean {
  return (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

function summarizeHtml(html: string): string {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1]?.replace(/\s+/g, ' ').trim() ?? '(no title)';
  const textPreview = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  return `length=${html.length}, title=${JSON.stringify(title)}, preview=${JSON.stringify(textPreview)}`;
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(Math.max(seconds * 1_000, 1_000), 30_000);
  }
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) {
      return Math.min(Math.max(delta, 1_000), 30_000);
    }
  }
  return null;
}

function computeBackoffMs(attempt: number, baseMs: number): number {
  const jitter = Math.floor(Math.random() * 1_000);
  return baseMs * 2 ** (attempt - 1) + jitter;
}

function makeOperatorId(wikiPageKey: string): string {
  const hash = createHash('sha256')
    .update(wikiPageKey)
    .digest('hex')
    .slice(0, 10);
  const asciiPrefix = wikiPageKey
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 16);
  return asciiPrefix ? `${asciiPrefix}-${hash.slice(0, 6)}` : `op-${hash}`;
}

function decodeWikiPageFromHref(href: string | undefined): string | null {
  if (!href) return null;
  const match = href.match(/^\.\/\?([^#]+)/);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function decodeWikiPageFromUrl(wikiUrl: string): string | null {
  try {
    const parsed = new URL(wikiUrl);
    if (!parsed.search || parsed.search.length <= 1) return null;
    return decodeURIComponent(parsed.search.slice(1));
  } catch {
    return null;
  }
}

function normalizeImageUrl(src: string | undefined): string | null {
  if (!src) return null;
  if (src.startsWith('data:')) return null;
  if (src.startsWith('http://') || src.startsWith('https://')) return src;
  return new URL(src.replace(/^\.?\//, ''), WIKIRU_BASE_URL).toString();
}

interface FetchRetryOptions {
  maxAttempts?: number;
  timeoutMs?: number;
  headers?: Record<string, string>;
}

async function fetchResourceWithRetry<T>(
  url: string,
  readBody: (res: Response) => Promise<T>,
  options: FetchRetryOptions = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_FETCH_ATTEMPTS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    ...options.headers,
  };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
        await res.body?.cancel();
        throw new HttpStatusError(url, res.status, retryAfterMs);
      }
      return await readBody(res);
    } catch (err) {
      const isRetryable =
        !(err instanceof HttpStatusError) ||
        RETRYABLE_HTTP_STATUSES.has(err.status);
      if (!isRetryable || attempt >= maxAttempts) {
        throw err;
      }
      const delayMs =
        err instanceof HttpStatusError && err.retryAfterMs !== null
          ? err.retryAfterMs
          : computeBackoffMs(attempt, 2_000);
      const reason = err instanceof Error ? err.message : String(err);
      console.warn(
        `Fetch attempt ${attempt}/${maxAttempts} failed (${reason}); retrying in ${(delayMs / 1_000).toFixed(1)}s...`,
      );
      await sleep(delayMs);
    }
  }

  throw new Error(`Unreachable: failed to fetch ${url}`);
}

async function fetchText(
  url: string,
  options?: FetchRetryOptions,
): Promise<string> {
  return fetchResourceWithRetry(url, (res) => res.text(), options);
}

async function fetchJson<T>(
  url: string,
  options?: FetchRetryOptions,
): Promise<T> {
  return fetchResourceWithRetry(
    url,
    (res) => res.json() as Promise<T>,
    options,
  );
}

async function fetchGameDataJson<T>(relativePath: string): Promise<T> {
  const githubToken = process.env.GITHUB_TOKEN?.trim();
  const apiCandidate = {
    url: `https://api.github.com/repos/${GAMEDATA_REPO}/contents/${relativePath}?ref=${GAMEDATA_REF}`,
    options: {
      headers: {
        Accept: 'application/vnd.github.raw+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(githubToken ? { Authorization: `Bearer ${githubToken}` } : {}),
      },
    } satisfies FetchRetryOptions,
  };
  const rawCandidate = {
    url: `https://raw.githubusercontent.com/${GAMEDATA_REPO}/${GAMEDATA_REF}/${relativePath}`,
    options: {} satisfies FetchRetryOptions,
  };

  // Prefer GitHub Contents API when GITHUB_TOKEN is available (avoids raw.githubusercontent.com 503 throttling on CI runners)
  const candidates = githubToken
    ? [apiCandidate, rawCandidate]
    : [rawCandidate, apiCandidate];

  let lastError: unknown;
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    try {
      return await fetchJson<T>(candidate.url, candidate.options);
    } catch (err) {
      lastError = err;
      if (i + 1 < candidates.length) {
        const reason = err instanceof Error ? err.message : String(err);
        console.warn(
          `Game data fetch failed from ${candidate.url} (${reason}); falling back to ${candidates[i + 1].url}...`,
        );
      }
    }
  }

  throw lastError;
}

async function fetchAndParseWikiruPage<T>(
  label: string,
  url: string,
  parse: (html: string) => T,
): Promise<T> {
  for (let attempt = 1; attempt <= WIKIRU_PARSE_MAX_ATTEMPTS; attempt++) {
    const html = await fetchText(url);
    try {
      return parse(html);
    } catch (err) {
      if (
        !(err instanceof WikiruUnexpectedHtmlError) ||
        err.isBotChallenge ||
        attempt >= WIKIRU_PARSE_MAX_ATTEMPTS
      ) {
        throw err;
      }
      const delayMs = computeBackoffMs(attempt, 3_000);
      console.warn(
        `Unexpected HTML for ${label} on attempt ${attempt}/${WIKIRU_PARSE_MAX_ATTEMPTS}: ${err.message}; retrying in ${(delayMs / 1_000).toFixed(1)}s...`,
      );
      await sleep(delayMs);
    }
  }

  throw new Error(`Unreachable: failed to fetch and parse ${label}`);
}

const VALID_BASE_ROOMS = new Set<string>([
  'CONTROL',
  'TRADING',
  'MANUFACTURE',
  'POWER',
  'DORMITORY',
  'HIRE',
  'MEETING',
  'WORKSHOP',
  'TRAINING',
]);

interface GameCharacterEntry {
  name: string;
  nationId: string | null;
  groupId: string | null;
  teamId: string | null;
  isSpChar?: boolean;
  subProfessionId?: string;
  tagList?: string[] | null;
}

interface GameBuildingData {
  chars: Record<
    string,
    {
      buffChar: Array<{
        buffData: Array<{ buffId: string }> | Record<string, never>;
      }>;
    }
  >;
  buffs: Record<
    string,
    {
      buffName: string;
      roomType: string;
      description: string;
    }
  >;
}

/**
 * Parse verified RIIC faction membership tooltips from wikiru ?基地スキル.
 * Returns maps of tag -> Set<operatorName> for active RIIC members (excluding 戦闘のみ).
 */
function parseWikiruBaseFactionTooltips(
  html: string,
): Map<BaseFactionTag, Set<string>> {
  const tagMembers = new Map<BaseFactionTag, Set<string>>();
  const re = /tippy\([^,]+,\s*\{\s*content:\s*'([^']+)'/g;
  const labelMatchers: Array<{
    tag: BaseFactionTag;
    test: (s: string) => boolean;
  }> = [
    {
      tag: 'sui',
      test: (s) =>
        s.includes('ニェン') && s.includes('シー') && s.includes('チョンユエ'),
    },
    {
      tag: 'rhine',
      test: (s) =>
        s.includes('イフリータ') &&
        s.includes('サリア') &&
        s.includes('ドロシー'),
    },
    {
      tag: 'lgd',
      test: (s) =>
        s.includes('チェン') &&
        s.includes('ホシグマ') &&
        s.includes('スワイヤー') &&
        !s.includes('炎獄ラヴァ'),
    },
    {
      tag: 'ursus_student',
      test: (s) =>
        s.includes('ロサ') &&
        s.includes('ズィマー') &&
        s.includes('イースチナ'),
    },
    {
      tag: 'lee',
      test: (s) =>
        s.includes('ワイフー') &&
        s.includes('ウン') &&
        s.includes('リー') &&
        !s.includes('ニェン'),
    },
    {
      tag: 'rainbow',
      test: (s) =>
        s.includes('Ash') && s.includes('Tachanka') && s.includes('Ela'),
    },
    {
      tag: 'kjerag',
      test: (s) =>
        s.includes('シルバーアッシュ') &&
        s.includes('ノーシス') &&
        s.includes('クーリエ'),
    },
    {
      tag: 'mh_cat',
      test: (s) =>
        s.includes('レウスSノイルホーン') &&
        s.includes('キリンRヤトウ') &&
        s.includes('テラ大陸調査団'),
    },
    {
      tag: 'mh_hunter',
      test: (s) =>
        s.includes('焔狐竜オーキッド') && s.includes('ジンオウSカタパルト'),
    },
    {
      tag: 'robot',
      test: (s) =>
        s.includes('Lancet-2') &&
        s.includes('Castle-3') &&
        s.includes('THRM-EX'),
    },
    {
      tag: 'abyssal',
      test: (s) =>
        s.includes('グレイディーア') &&
        s.includes('スカジ') &&
        s.includes('スペクター'),
    },
    {
      tag: 'pinus',
      test: (s) =>
        s.includes('フレイムテイル') &&
        s.includes('ファートゥース') &&
        s.includes('ワイルドメイン') &&
        !s.includes('ヴィヴィアナ'),
    },
    {
      tag: 'knight',
      test: (s) =>
        s.includes('耀騎士ニアール') &&
        s.includes('ヴィヴィアナ') &&
        s.includes('ブレミシャイン'),
    },
    {
      tag: 'bsw',
      test: (s) =>
        s.includes('フランカ') &&
        s.includes('リスカム') &&
        s.includes('アーモンド'),
    },
    {
      tag: 'glasgow',
      test: (s) =>
        s.includes('シージ') &&
        s.includes('インドラ') &&
        s.includes('モーガン'),
    },
    {
      tag: 'siracusa',
      test: (s) =>
        s.includes('ラップランド') &&
        s.includes('ヴィジェル') &&
        s.includes('シャマレ'),
    },
    {
      tag: 'elite_op',
      test: (s) =>
        s.includes('レイディアン') &&
        s.includes('ロゴス') &&
        s.includes('ロスモンティス'),
    },
    {
      tag: 'laterano',
      test: (s) =>
        s.includes('モスティマ') &&
        s.includes('フィアメッタ') &&
        s.includes('アルケット'),
    },
    {
      tag: 'durin',
      test: (s) =>
        s.includes('ミニマリスト') &&
        s.includes('テンニンカ') &&
        s.includes('ドゥリン'),
    },
  ];

  for (const match of html.matchAll(re)) {
    const raw = match[1];
    if (!raw?.includes('対象オペレーター')) continue;
    const clean = raw
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    // Keep only the RIIC-active portion before "戦闘のみ：" or "詳細:"
    const beforeBattleOnly = clean.split(/戦闘のみ[:：]/)[0] ?? clean;
    const beforeDetail =
      beforeBattleOnly.split(/詳細[:：]/)[0] ?? beforeBattleOnly;
    const afterPrefix =
      beforeDetail.split(/対象オペレーター[:：]/)[1] ?? beforeDetail;
    const names = afterPrefix
      .split(/[、,]/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (names.length === 0) continue;

    for (const matcher of labelMatchers) {
      if (matcher.test(afterPrefix)) {
        const set = tagMembers.get(matcher.tag) ?? new Set<string>();
        for (const name of names) set.add(name);
        tagMembers.set(matcher.tag, set);
      }
    }
  }

  if (tagMembers.size < 10) {
    throw new WikiruUnexpectedHtmlError(
      `Parsed only ${tagMembers.size} RIIC faction groups from wikiru (expected >= 10). Aborting.`,
      html,
    );
  }

  return tagMembers;
}

function stripGameRichText(text: string): string {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildBaseOperators(
  allOperators: Operator[],
  buildingData: GameBuildingData,
  characterTable: Record<string, GameCharacterEntry>,
  wikiruFactionMembers: Map<BaseFactionTag, Set<string>>,
): BaseOperator[] {
  const opByName = new Map<string, Operator>();
  const amiyaAliases: string[] = [];
  for (const op of allOperators) {
    opByName.set(op.name, op);
    if (op.name === 'アーミヤ(前衛)' || op.name === 'アーミヤ(医療)') {
      amiyaAliases.push(op.id);
    }
  }

  const baseOperators: BaseOperator[] = [];
  for (const [gameId, charBuilding] of Object.entries(buildingData.chars)) {
    const charMeta = characterTable[gameId];
    if (!charMeta) continue;
    const op = opByName.get(charMeta.name);
    if (!op) continue;

    const skills: BaseSkillEntry[] = [];
    for (const slot of charBuilding.buffChar) {
      if (!Array.isArray(slot.buffData) || slot.buffData.length === 0) continue;
      const best = slot.buffData[slot.buffData.length - 1];
      if (!best) continue;
      const def = buildingData.buffs[best.buffId];
      if (!def || !VALID_BASE_ROOMS.has(def.roomType)) continue;
      skills.push({
        buffId: best.buffId,
        buffName: def.buffName,
        roomType: def.roomType as BaseRoomType,
        description: stripGameRichText(def.description),
      });
    }

    const isSpChar = Boolean(charMeta.isSpChar);
    const isRobot = Boolean(charMeta.tagList?.includes('ロボット'));
    const tags = new Set<BaseFactionTag>();

    if (isSpChar) tags.add('alter');
    if (isRobot) tags.add('robot');
    if (charMeta.subProfessionId === 'wandermedic') tags.add('wandermedic');

    // Game-data derived factions (strictly respecting RIIC alter exclusion rule when not overridden by wikiru tooltip)
    if (charMeta.teamId === 'laios') tags.add('laios');
    if (charMeta.teamId === 'mujica') tags.add('mujica');
    if (charMeta.teamId === 'reserve1' && !isSpChar) tags.add('a1');
    if (charMeta.groupId === 'karlan' && !isSpChar) tags.add('karlan');
    if (charMeta.groupId === 'sui') tags.add('sui');
    if (charMeta.teamId === 'rainbow') tags.add('rainbow');
    if (charMeta.teamId === 'lee' && !isSpChar) tags.add('lee');
    if (charMeta.groupId === 'pinus' && !isSpChar) tags.add('pinus');

    // Wikiru verified RIIC faction tooltips (handles special inclusions & battle-only alter exclusions accurately)
    for (const [tag, members] of wikiruFactionMembers) {
      if (members.has(op.name)) {
        tags.add(tag);
      }
    }

    // Fallback from character_table if a tooltip wasn't present on wikiru
    if (!isSpChar) {
      if (!wikiruFactionMembers.has('rhine') && charMeta.groupId === 'rhine')
        tags.add('rhine');
      if (!wikiruFactionMembers.has('bsw') && charMeta.groupId === 'blacksteel')
        tags.add('bsw');
      if (
        !wikiruFactionMembers.has('glasgow') &&
        charMeta.groupId === 'glasgow'
      )
        tags.add('glasgow');
      if (!wikiruFactionMembers.has('lgd') && charMeta.groupId === 'lgd')
        tags.add('lgd');
      if (
        !wikiruFactionMembers.has('abyssal') &&
        charMeta.groupId === 'abyssal'
      )
        tags.add('abyssal');
      if (
        !wikiruFactionMembers.has('ursus_student') &&
        charMeta.teamId === 'student'
      )
        tags.add('ursus_student');
      if (!wikiruFactionMembers.has('kjerag') && charMeta.nationId === 'kjerag')
        tags.add('kjerag');
      if (
        !wikiruFactionMembers.has('laterano') &&
        charMeta.nationId === 'laterano'
      )
        tags.add('laterano');
      if (
        !wikiruFactionMembers.has('siracusa') &&
        charMeta.nationId === 'siracusa'
      )
        tags.add('siracusa');
    }

    baseOperators.push({
      id: op.id,
      aliasIds: op.name === 'アーミヤ' ? amiyaAliases : [],
      gameId,
      name: op.name,
      rarity: op.rarity,
      operatorClass: op.operatorClass,
      iconPath: op.iconPath,
      wikiUrl: op.wikiUrl,
      isSpChar,
      isRobot,
      baseTags: Array.from(tags).sort(),
      skills,
    });
  }

  // Sort deterministically matching operators.json order
  const orderIndex = new Map<string, number>(
    allOperators.map((op, i) => [op.id, i]),
  );
  baseOperators.sort(
    (a, b) => (orderIndex.get(a.id) ?? 9999) - (orderIndex.get(b.id) ?? 9999),
  );

  return baseOperators;
}

async function fetchBuffer(url: string): Promise<Buffer> {
  return fetchResourceWithRetry(url, async (res) =>
    Buffer.from(await res.arrayBuffer()),
  );
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractIconMapFromRecruitPage(
  $: cheerio.CheerioAPI,
): Map<string, string> {
  const iconMap = new Map<string, string>();

  $('a[href^="./?"]').each((_, el) => {
    const $a = $(el);
    const pageKey = decodeWikiPageFromHref($a.attr('href'));
    if (!pageKey || iconMap.has(pageKey)) return;

    const $imgInside = $a.find('img').first();
    const insideSrc = normalizeImageUrl(
      $imgInside.attr('data-src') ?? $imgInside.attr('src'),
    );
    if (insideSrc?.includes('attach2/')) {
      iconMap.set(pageKey, insideSrc);
      return;
    }

    const prev = el.prev;
    if (prev && prev.type === 'tag' && prev.name === 'img') {
      const $prevImg = $(prev);
      const prevSrc = normalizeImageUrl(
        $prevImg.attr('data-src') ?? $prevImg.attr('src'),
      );
      if (prevSrc?.includes('attach2/')) {
        iconMap.set(pageKey, prevSrc);
      }
    }
  });

  return iconMap;
}

async function findIconFromOperatorPage(
  wikiUrl: string,
): Promise<string | null> {
  try {
    const html = await fetchText(wikiUrl, { maxAttempts: 2 });
    const $ = cheerio.load(html);
    let candidate: string | null = null;

    $('img').each((_, img) => {
      if (candidate) return;
      const src = normalizeImageUrl(
        $(img).attr('data-src') ?? $(img).attr('src'),
      );
      if (!src?.includes('attach2/')) return;
      const alt = ($(img).attr('alt') ?? '').toLowerCase();
      if (src.toLowerCase().includes('69636f6e') || alt.includes('icon')) {
        candidate = src;
      }
    });

    return candidate;
  } catch (err) {
    console.warn(`Fallback icon lookup failed for ${wikiUrl}:`, err);
    return null;
  }
}

function parseCharacterListPage(html: string): {
  operators: Array<{
    operator: Omit<Operator, 'iconPath'>;
    wikiPageKey: string;
  }>;
  iconMap: Map<string, string>;
} {
  const $ = cheerio.load(html);
  const iconMap = new Map<string, string>();
  const seenIds = new Set<string>();
  const operators: Array<{
    operator: Omit<Operator, 'iconPath'>;
    wikiPageKey: string;
  }> = [];

  let currentRarity: Rarity | null = null;
  let validSection = false;

  $('h2, h3, table[id^="sortabletable"]').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'h2') {
      validSection = false;
      currentRarity = null;
      return;
    }

    if (tag === 'h3') {
      const text = $(el).text().trim();
      const match = text.match(/^★([1-6])キャラ/);
      if (match?.[1]) {
        currentRarity = Number(match[1]) as Rarity;
        validSection = true;
      } else {
        // Skip 日本未実装キャラ and 統合戦略・保全駐在限定キャラ
        validSection = false;
      }
      return;
    }

    if (tag === 'table' && validSection && currentRarity !== null) {
      const rarity = currentRarity;
      $(el)
        .find('tbody tr')
        .each((__, tr) => {
          const $cells = $(tr).find('td');
          if ($cells.length < 4) return;

          const $img = $cells.eq(0).find('img').first();
          const imgSrc = normalizeImageUrl(
            $img.attr('data-src') ?? $img.attr('src'),
          );

          const $nameCell = $cells.eq(1);
          const $link = $nameCell.find('a').first();
          const name = ($link.text() || $nameCell.text()).trim();
          if (!name) return;

          const href =
            $link.attr('href') ?? $cells.eq(0).find('a').first().attr('href');
          const wikiPageKey = decodeWikiPageFromHref(href) ?? name;
          const wikiUrl = `${WIKIRU_BASE_URL}?${encodeURIComponent(wikiPageKey)}`;

          const classText = $cells.eq(2).text().trim();
          if (!VALID_CLASSES.has(classText)) {
            throw new Error(
              `Invalid class "${classText}" for operator ${name} on character list`,
            );
          }
          const operatorClass = classText as OperatorClass;
          const subClass = $cells.eq(3).text().trim();

          const id = makeOperatorId(wikiPageKey);
          if (seenIds.has(id)) return;
          seenIds.add(id);

          if (imgSrc?.includes('attach2/')) {
            iconMap.set(wikiPageKey, imgSrc);
          }

          operators.push({
            wikiPageKey,
            operator: {
              id,
              name,
              rarity,
              operatorClass,
              subClass,
              wikiUrl,
            },
          });
        });
    }
  });

  if (operators.length < 300) {
    throw new WikiruUnexpectedHtmlError(
      `Parsed only ${operators.length} operators from character list (expected >= 300). Aborting.`,
      html,
    );
  }

  // Sort top-to-bottom: Rarity descending (★6 -> ★1), then Class order, then Japanese name
  operators.sort((a, b) => {
    if (a.operator.rarity !== b.operator.rarity) {
      return b.operator.rarity - a.operator.rarity;
    }
    const classDiff =
      (CLASS_ORDER.get(a.operator.operatorClass) ?? 99) -
      (CLASS_ORDER.get(b.operator.operatorClass) ?? 99);
    if (classDiff !== 0) return classDiff;
    return a.operator.name.localeCompare(b.operator.name, 'ja');
  });

  return { operators, iconMap };
}

function parseRecruitPage(html: string): {
  sourceUpdatedAt: string | null;
  operators: Array<{
    operator: Omit<RecruitOperator, 'iconPath'>;
    wikiPageKey: string;
  }>;
  iconMap: Map<string, string>;
} {
  const $ = cheerio.load(html);

  const $table = $('#sortabletable1');
  if ($table.length === 0) {
    throw new WikiruUnexpectedHtmlError(
      'Could not find #sortabletable1 on wikiru recruit page. HTML structure may have changed.',
      html,
    );
  }

  let sourceUpdatedAt: string | null = null;
  const rgnDesc = $table
    .closest('.rgn-container')
    .find('.rgn-description')
    .text();
  const dateMatch = rgnDesc.match(/最終更新[:：]\s*(\d{4}\/\d{1,2}\/\d{1,2})/);
  if (dateMatch?.[1]) {
    sourceUpdatedAt = dateMatch[1];
  }

  const headers: string[] = [];
  $table
    .find('thead tr')
    .first()
    .find('th')
    .each((_, th) => {
      headers.push($(th).text().trim());
    });

  const nameIdx = headers.indexOf('名前');
  const rarityIdx = headers.indexOf('★');
  const classIdx = headers.indexOf('職業');
  const addedIdx = headers.indexOf('追加日');

  if (nameIdx < 0 || rarityIdx < 0 || classIdx < 0) {
    throw new Error(`Unexpected table headers: ${headers.join(', ')}`);
  }

  const tagColumns: Array<{ index: number; tag: RecruitTag }> = [];
  const unknownHeaders: string[] = [];

  for (let i = 0; i < headers.length; i++) {
    if (i === nameIdx || i === rarityIdx || i === classIdx || i === addedIdx) {
      continue;
    }
    const header = headers[i];
    if (ALL_RECRUIT_TAG_SET.has(header)) {
      tagColumns.push({ index: i, tag: header as RecruitTag });
    } else {
      unknownHeaders.push(header);
    }
  }

  if (unknownHeaders.length > 0) {
    console.warn(
      `Warning: unknown tag columns encountered in wikiru table: ${unknownHeaders.join(', ')}`,
    );
  }

  const operators: Array<{
    operator: Omit<RecruitOperator, 'iconPath'>;
    wikiPageKey: string;
  }> = [];

  $table.find('tbody tr').each((_, tr) => {
    const $cells = $(tr).find('td');
    if ($cells.length !== headers.length) return;

    const $nameCell = $cells.eq(nameIdx);
    const $link = $nameCell.find('a').first();
    const name = ($link.text() || $nameCell.text()).trim();
    if (!name) return;

    const wikiPageKey = decodeWikiPageFromHref($link.attr('href')) ?? name;
    const wikiUrl = `${WIKIRU_BASE_URL}?${encodeURIComponent(wikiPageKey)}`;

    const rarityText = $cells.eq(rarityIdx).text().trim();
    const rarityMatch = rarityText.match(/★([1-6])/);
    if (!rarityMatch?.[1]) {
      throw new Error(`Invalid rarity "${rarityText}" for operator ${name}`);
    }
    const rarity = Number(rarityMatch[1]) as Rarity;

    const classText = $cells.eq(classIdx).text().trim();
    if (!VALID_CLASSES.has(classText)) {
      throw new Error(`Invalid class "${classText}" for operator ${name}`);
    }
    const operatorClass = classText as OperatorClass;

    const tagSet = new Set<RecruitTag>();
    tagSet.add(operatorClass);
    if (rarity === 5) {
      tagSet.add('エリート');
    }
    if (rarity === 6) {
      tagSet.add('上級エリート');
    }

    for (const { index, tag } of tagColumns) {
      const value = $cells.eq(index).text().trim();
      if (value.length > 0) {
        tagSet.add(tag);
      }
    }

    const addedAt = addedIdx >= 0 ? $cells.eq(addedIdx).text().trim() : '';

    operators.push({
      wikiPageKey,
      operator: {
        id: makeOperatorId(wikiPageKey),
        name,
        rarity,
        operatorClass,
        tags: Array.from(tagSet),
        addedAt,
        wikiUrl,
      },
    });
  });

  if (operators.length < 100) {
    throw new WikiruUnexpectedHtmlError(
      `Parsed only ${operators.length} recruit operators (expected >= 100). Aborting.`,
      html,
    );
  }

  operators.sort((a, b) => {
    if (a.operator.rarity !== b.operator.rarity) {
      return a.operator.rarity - b.operator.rarity;
    }
    const classDiff =
      (CLASS_ORDER.get(a.operator.operatorClass) ?? 99) -
      (CLASS_ORDER.get(b.operator.operatorClass) ?? 99);
    if (classDiff !== 0) return classDiff;
    return a.operator.name.localeCompare(b.operator.name, 'ja');
  });

  const iconMap = extractIconMapFromRecruitPage($);
  return { sourceUpdatedAt, operators, iconMap };
}

interface IconSyncTarget {
  id: string;
  name: string;
  wikiPageKey: string;
  wikiUrl: string;
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const workerCount = Math.min(Math.max(concurrency, 1), items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < items.length) {
        const index = cursor;
        cursor += 1;
        await worker(items[index]);
      }
    }),
  );
}

async function tryFetchCachedIconFromSite(
  filename: string,
): Promise<Buffer | null> {
  if (!ICON_CACHE_BASE_URL) return null;
  const url = `${ICON_CACHE_BASE_URL}/img/operators/${encodeURIComponent(filename)}`;
  try {
    const result = await fetchResourceWithRetry(
      url,
      async (res) => ({
        contentType: res.headers.get('content-type') ?? '',
        buffer: Buffer.from(await res.arrayBuffer()),
      }),
      { maxAttempts: 3, timeoutMs: 15_000 },
    );
    // Cloudflare Pages SPA fallback serves HTTP 200 text/html for missing paths;
    // verify both Content-Type and WebP magic bytes.
    if (
      result.contentType.toLowerCase().startsWith('image/webp') &&
      isWebpBuffer(result.buffer)
    ) {
      return result.buffer;
    }
    return null;
  } catch (err) {
    if (err instanceof HttpStatusError && err.status === 404) {
      return null;
    }
    console.warn(`Live-site icon cache lookup failed for ${filename}:`, err);
    return null;
  }
}

async function fetchIconsFromLiveSite(
  targets: IconSyncTarget[],
): Promise<Set<string>> {
  const fetchedIds = new Set<string>();
  if (targets.length === 0 || !ICON_CACHE_BASE_URL) {
    return fetchedIds;
  }

  await runWithConcurrency(targets, ICON_CACHE_CONCURRENCY, async (target) => {
    const filename = `${target.id}.webp`;
    const buffer = await tryFetchCachedIconFromSite(filename);
    if (!buffer) return;
    await writeFile(path.join(ICONS_OUTPUT_DIR, filename), buffer);
    fetchedIds.add(target.id);
  });

  return fetchedIds;
}

async function cleanupStaleIcons(expectedFiles: Set<string>): Promise<void> {
  const existingFiles = await readdir(ICONS_OUTPUT_DIR);
  for (const file of existingFiles) {
    if (file.endsWith('.webp') && !expectedFiles.has(file)) {
      await unlink(path.join(ICONS_OUTPUT_DIR, file));
    }
  }
}

async function syncAllIcons(
  targets: IconSyncTarget[],
  iconMap: Map<string, string>,
): Promise<Map<string, string | null>> {
  await mkdir(ICONS_OUTPUT_DIR, { recursive: true });

  const iconPathById = new Map<string, string | null>();
  const expectedFiles = new Set<string>();
  const uniqueTargets: IconSyncTarget[] = [];
  const seenIds = new Set<string>();
  for (const target of targets) {
    if (seenIds.has(target.id)) continue;
    seenIds.add(target.id);
    uniqueTargets.push(target);
  }

  let downloaded = 0;
  let siteCached = 0;
  let localCached = 0;
  let missing = 0;

  if (skipIcons) {
    for (const target of uniqueTargets) {
      const filename = `${target.id}.webp`;
      const exists = await fileExists(path.join(ICONS_OUTPUT_DIR, filename));
      if (exists) expectedFiles.add(filename);
      iconPathById.set(target.id, exists ? `/img/operators/${filename}` : null);
    }
    console.log(
      `Icons synced: downloaded=0, siteCached=0, localCached=0, missing=0`,
    );
    return iconPathById;
  }

  const missingLocally: IconSyncTarget[] = [];
  for (const target of uniqueTargets) {
    const filename = `${target.id}.webp`;
    const outputFile = path.join(ICONS_OUTPUT_DIR, filename);
    const relativeIconPath = `/img/operators/${filename}`;

    if (!forceIcons && (await fileExists(outputFile))) {
      expectedFiles.add(filename);
      localCached += 1;
      iconPathById.set(target.id, relativeIconPath);
    } else {
      missingLocally.push(target);
    }
  }

  const siteFetchedIds =
    !forceIcons && missingLocally.length > 0
      ? await fetchIconsFromLiveSite(missingLocally)
      : new Set<string>();

  const toDownloadFromWikiru: IconSyncTarget[] = [];
  for (const target of missingLocally) {
    const filename = `${target.id}.webp`;
    if (siteFetchedIds.has(target.id)) {
      expectedFiles.add(filename);
      siteCached += 1;
      iconPathById.set(target.id, `/img/operators/${filename}`);
    } else {
      toDownloadFromWikiru.push(target);
    }
  }

  for (const target of toDownloadFromWikiru) {
    const filename = `${target.id}.webp`;
    const outputFile = path.join(ICONS_OUTPUT_DIR, filename);
    const relativeIconPath = `/img/operators/${filename}`;

    let iconUrl =
      iconMap.get(target.wikiPageKey) ?? iconMap.get(target.name) ?? null;
    if (!iconUrl) {
      await sleep(150);
      iconUrl = await findIconFromOperatorPage(target.wikiUrl);
    }

    if (!iconUrl) {
      console.warn(`No icon found for ${target.name} (${target.wikiPageKey})`);
      missing += 1;
      iconPathById.set(target.id, null);
      continue;
    }

    try {
      const raw = await fetchBuffer(iconUrl);
      await sharp(raw)
        .resize(96, 96, { fit: 'cover' })
        .webp({ quality: 85 })
        .toFile(outputFile);
      expectedFiles.add(filename);
      downloaded += 1;
      iconPathById.set(target.id, relativeIconPath);
      await sleep(50);
    } catch (err) {
      console.warn(`Failed to download/convert icon for ${target.name}:`, err);
      missing += 1;
      iconPathById.set(target.id, null);
    }
  }

  await cleanupStaleIcons(expectedFiles);

  console.log(
    `Icons synced: downloaded=${downloaded}, siteCached=${siteCached}, localCached=${localCached}, missing=${missing}`,
  );
  return iconPathById;
}

async function syncIconsOnly(): Promise<void> {
  const [operatorDataset, recruitDataset] = await Promise.all([
    readFile(OPERATORS_OUTPUT_PATH, 'utf-8').then(
      (text) => JSON.parse(text) as OperatorDataset,
    ),
    readFile(RECRUIT_OUTPUT_PATH, 'utf-8').then(
      (text) => JSON.parse(text) as RecruitDataset,
    ),
  ]);

  const iconTargets: IconSyncTarget[] = [];
  const seenTargetIds = new Set<string>();
  for (const op of [
    ...operatorDataset.operators,
    ...recruitDataset.operators,
  ]) {
    if (!op.iconPath || seenTargetIds.has(op.id)) continue;
    seenTargetIds.add(op.id);
    iconTargets.push({
      id: op.id,
      name: op.name,
      wikiPageKey: decodeWikiPageFromUrl(op.wikiUrl) ?? op.name,
      wikiUrl: op.wikiUrl,
    });
  }

  await mkdir(ICONS_OUTPUT_DIR, { recursive: true });

  const missingLocally: IconSyncTarget[] = [];
  const expectedFiles = new Set<string>();
  let localCached = 0;
  for (const target of iconTargets) {
    const filename = `${target.id}.webp`;
    expectedFiles.add(filename);
    if (
      forceIcons ||
      !(await fileExists(path.join(ICONS_OUTPUT_DIR, filename)))
    ) {
      missingLocally.push(target);
    } else {
      localCached += 1;
    }
  }

  const siteFetchedIds =
    !forceIcons && missingLocally.length > 0
      ? await fetchIconsFromLiveSite(missingLocally)
      : new Set<string>();

  const stillMissing = missingLocally.filter(
    (target) => !siteFetchedIds.has(target.id),
  );

  if (stillMissing.length === 0) {
    await cleanupStaleIcons(expectedFiles);
    console.log(
      `Icons ready: siteCached=${siteFetchedIds.size}, localCached=${localCached}, missing=0. Skipping wikiru fetches.`,
    );
    return;
  }

  console.log(
    `${stillMissing.length} operator icon(s) not found locally or on ${ICON_CACHE_BASE_URL || 'live site'}; fetching icon mappings from wikiru...`,
  );
  const { iconMap: charIconMap } = await fetchAndParseWikiruPage(
    'character list',
    CHARACTER_LIST_URL,
    parseCharacterListPage,
  );
  const { iconMap: recruitIconMap } = await fetchAndParseWikiruPage(
    'recruitment page',
    RECRUIT_PAGE_URL,
    parseRecruitPage,
  );

  const mergedIconMap = new Map<string, string>(recruitIconMap);
  for (const [key, url] of charIconMap) {
    mergedIconMap.set(key, url);
  }

  await syncAllIcons(iconTargets, mergedIconMap);
}

async function main(): Promise<void> {
  if (iconsOnly) {
    await syncIconsOnly();
    return;
  }

  console.log(`Fetching character list from ${CHARACTER_LIST_URL} ...`);
  const { operators: allEntries, iconMap: charIconMap } =
    await fetchAndParseWikiruPage(
      'character list',
      CHARACTER_LIST_URL,
      parseCharacterListPage,
    );
  console.log(
    `Parsed ${allEntries.length} JP operators, icons mapped: ${charIconMap.size}`,
  );

  console.log(`Fetching recruitment data from ${RECRUIT_PAGE_URL} ...`);
  const {
    sourceUpdatedAt,
    operators: recruitEntries,
    iconMap: recruitIconMap,
  } = await fetchAndParseWikiruPage(
    'recruitment page',
    RECRUIT_PAGE_URL,
    parseRecruitPage,
  );
  console.log(
    `Parsed ${recruitEntries.length} recruit operators (wikiru last updated: ${sourceUpdatedAt ?? 'unknown'}), icons mapped: ${recruitIconMap.size}`,
  );

  // Merge icon maps (character list icons take priority as every row has its direct icon)
  const mergedIconMap = new Map<string, string>(recruitIconMap);
  for (const [key, url] of charIconMap) {
    mergedIconMap.set(key, url);
  }

  const iconTargets: IconSyncTarget[] = [];
  const seenTargetIds = new Set<string>();
  for (const { operator, wikiPageKey } of [...allEntries, ...recruitEntries]) {
    if (seenTargetIds.has(operator.id)) continue;
    seenTargetIds.add(operator.id);
    iconTargets.push({
      id: operator.id,
      name: operator.name,
      wikiPageKey,
      wikiUrl: operator.wikiUrl,
    });
  }

  const iconPathById = await syncAllIcons(iconTargets, mergedIconMap);

  const allOperators: Operator[] = allEntries.map(({ operator }) => ({
    ...operator,
    iconPath: iconPathById.get(operator.id) ?? null,
  }));

  const recruitOperators: RecruitOperator[] = recruitEntries.map(
    ({ operator }) => ({
      ...operator,
      iconPath: iconPathById.get(operator.id) ?? null,
    }),
  );

  const operatorDataset: OperatorDataset = {
    sourceUrl: CHARACTER_LIST_URL,
    operatorCount: allOperators.length,
    operators: allOperators,
  };

  const recruitDataset: RecruitDataset = {
    sourceUrl: `${RECRUIT_PAGE_URL}#xa39b010`,
    sourceUpdatedAt,
    operatorCount: recruitOperators.length,
    operators: recruitOperators,
  };

  await mkdir(path.dirname(OPERATORS_OUTPUT_PATH), { recursive: true });
  await writeFile(
    OPERATORS_OUTPUT_PATH,
    `${JSON.stringify(operatorDataset, null, 2)}\n`,
    'utf-8',
  );
  console.log(`Wrote ${OPERATORS_OUTPUT_PATH}`);

  await writeFile(
    RECRUIT_OUTPUT_PATH,
    `${JSON.stringify(recruitDataset, null, 2)}\n`,
    'utf-8',
  );
  console.log(`Wrote ${RECRUIT_OUTPUT_PATH}`);

  console.log(
    `Fetching RIIC base skill data from ${BUILDING_DATA_URL} & ${BASE_SKILL_PAGE_URL} ...`,
  );
  const [buildingData, characterTable, wikiruFactions] = await Promise.all([
    fetchGameDataJson<GameBuildingData>(BUILDING_DATA_PATH),
    fetchGameDataJson<Record<string, GameCharacterEntry>>(CHARACTER_TABLE_PATH),
    fetchAndParseWikiruPage(
      'base skill page',
      BASE_SKILL_PAGE_URL,
      parseWikiruBaseFactionTooltips,
    ),
  ]);
  console.log(
    `Parsed ${wikiruFactions.size} verified RIIC faction groups from wikiru`,
  );

  const baseOperators = buildBaseOperators(
    allOperators,
    buildingData,
    characterTable,
    wikiruFactions,
  );
  if (baseOperators.length < 300) {
    throw new Error(
      `Built only ${baseOperators.length} base operators (expected >= 300). Aborting.`,
    );
  }

  const baseDataset: BaseDataset = {
    sourceUrl: BASE_SKILL_PAGE_URL,
    gameDataSourceUrl: BUILDING_DATA_URL,
    operatorCount: baseOperators.length,
    operators: baseOperators,
  };

  await writeFile(
    BASE_OPERATORS_OUTPUT_PATH,
    `${JSON.stringify(baseDataset, null, 2)}\n`,
    'utf-8',
  );
  console.log(
    `Wrote ${BASE_OPERATORS_OUTPUT_PATH} (${baseOperators.length} operators)`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
