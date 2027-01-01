import { validateSerialGenreSelection } from "./serial-genres.mjs";
import { resolveNarrativeDirection, narrativeDirectionFromPayload, normalizeTonePlan, normalizeToneAssessment } from "./serial-direction.mjs";

const JOB_TYPES = new Set([
  "concept_candidates",
  "concept_selection",
  "concept_gate",
  "voice_sample",
  "voice_review",
  "build_bible",
  "replan_arc",
  "build_arc",
  "build_episode_card",
  "revise_episode_card",
  "write_draft",
  "editorial_critique",
  "editorial_review",
  "rewrite_draft",
  "line_polish"
]);

const STORYHEAVEN_PUBLIC_SYNOPSIS_META_PATTERNS = Object.freeze([
  /\d+\s*(?:권|화|회차)/iu,
  /(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*권\s*(?:동안|짜리|분량|구성|규모|에\s*걸쳐)/iu,
  /(?:전체|총)\s*(?:권수|화수|회차)/iu,
  /권당\s*\d+\s*(?:화|회차)/iu,
  /(?:매\s*(?:화|회|회차)|회차마다)/iu,
  /(?:반복|서사|사건|에피소드|연재)\s*엔진/iu,
  /(?:프롤로그|본편\s*\d*\s*화|첫\s*(?:화|회차)|다음\s*(?:화|회차)|회차\s*(?:구성|전개|약속))/iu,
  /(?:초반|중반|후반|마지막)\s*(?:권|부)(?:\s*(?:에는|에서|까지|부터))?/iu,
  /(?:장기\s*(?:연재|전개|구조|설계)|권별\s*(?:전개|구성|갈등)|향후\s*(?:전개|계획))/iu,
  /(?:독자|운영자|작가)\s*(?:는|가|에게|를)/iu,
  /(?:결말에서|마지막에는|최종적으로)/iu,
  /(?:판타지|코미디|로맨스|액션|미스터리|스릴러|공포|에스에프|sf|무협|드라마)(?:는|가|의)\s*.{0,40}(?:담당|보상|엔진|역할|작동)/iu,
  /(?:작품|소설|이야기)(?:의|은|는)\s*(?:반복|장기|회차|권별|전체)\s*(?:구조|전개|엔진|설계)/iu
]);

export const STORYHEAVEN_SERIAL_LIMITS = Object.freeze({
  conceptPolicy: 4_000,
  cadenceMinutesMin: 15,
  cadenceMinutesMax: 10_080,
  targetEpisodeCountMin: 1,
  targetEpisodeCountMax: 10,
  seriesVolumeCountMin: 1,
  seriesVolumeCountMax: 30,
  episodesPerVolumeMin: 10,
  episodesPerVolumeMax: 50,
  internalEpisodeNoMax: 1_501,
  continuationBatchCounts: Object.freeze([1, 3, 5]),
  episodesPerArcMin: 6,
  episodesPerArcMax: 30,
  scenesMin: 3,
  scenesMax: 5,
  draftCharactersMin: 2_500,
  draftCharactersMax: 12_000,
  rewriteMax: 2,
  jobPayloadBytes: 256 * 1024,
  quality: Object.freeze({
    koreanReadability: 85,
    canonConsistency: 95,
    causality: 90,
    readerOrientation: 85,
    sceneVisualization: 85,
    openingGrip: 75,
    narrativeMomentum: 80,
    emotionalPayoff: 75,
    genrePromise: 80,
    curiosityAndHook: 80,
    characterAgency: 75,
    characterAttachment: 78,
    relationshipMomentum: 78,
    readerReward: 82,
    premiseAccessibility: 88,
    novelty: 65
  })
});

export const STORYHEAVEN_OPENING_PILOT_MODES = Object.freeze({
  single: "single_episode",
  incubation: "three_episode_incubation"
});

export const STORYHEAVEN_OPENING_PILOT_APPROVAL_MODES = Object.freeze({
  automatic: "system_auto",
  operator: "operator_review"
});

const STORYHEAVEN_DEFAULT_CONCEPT_POLICY_BASE = Object.freeze([
  "중학생 독자도 첫 장면부터 인물과 사건을 따라갈 수 있는 쉬운 한국어로 쓴다.",
  "첫 2개 문단 안에 시점 인물, 장소, 사건 전의 평소 상태와 당장 이루려는 목표를 밝히고, 3번째 문단까지 처음 달라진 현상과 실패할 때의 손실을 구체적으로 보여준다.",
  "첫 문단의 낯선 고유 용어는 1개 이하, 첫 장면 전체는 3개 이하로 제한하며 처음 나온 문단에서 쉬운 뜻과 눈에 보이는 작동 결과를 함께 설명한다.",
  "첫 회차는 장편의 주인공과 고유 규칙을 행동으로 이해시키고 본편 1화를 기대하게 만드는 프롤로그로 쓰며, 단편처럼 모든 갈등을 끝내지 않는다.",
  "설정한 전체 권수와 권당 화수에 맞춰 장기 갈등과 성장 단계를 배분하고, 선택한 장르의 익숙한 보상을 매 화 제공한다.",
  "주인공의 선택이 결과를 만들고 그 결과가 다음 갈등으로 이어지게 하며, 같은 도입 방식과 반전과 끝맺음을 연속해서 반복하지 않는다."
]);

const STORYHEAVEN_PREMISE_COHERENCE_POLICY = Object.freeze([
  "참신성은 설정값을 따르며, 기본 2에서는 익숙한 장르 문법과 인간적인 갈등을 중심에 두고 한 가지 분명한 차별점만 더한다. 서로 무관한 직업·사물·마법 규칙을 억지로 결합해 낯설게 만드는 방식은 피한다.",
  "현실에서 하던 작업과 같은 일을 이세계에서 곧바로 맡기는 도입을 반복하지 않는다. 이전 삶의 경험은 선택에 간접적으로만 영향을 주고, 새 세계의 직업·능력·도구와 일대일로 대응시키지 않는다.",
  "낯선 세계나 집단에 들어온 주인공은 경계·오해·검증·보호자·거래처럼 받아들여지는 과정을 거친다. 이름·출신·능력을 알게 되는 정보 출처와 언어가 통하는 이유를 설정집과 장면에서 일관되게 지킨다.",
  "특별 능력은 익숙한 장르 기반 위에 핵심 효과 하나, 발동 조건 하나, 대가나 한계 하나로 설명한다. 서로 무관한 행동이나 사물을 여러 단계로 이어 붙인 발동 장치는 사용하지 않는다."
]);

const STORYHEAVEN_READER_APPEAL_POLICY = Object.freeze([
  "작품의 고유 용어와 능력 규칙을 빼고도 주인공이 무엇을 원하고 왜 실패가 아픈지 한 문장으로 설명할 수 있어야 한다. 선량함만으로 성격을 대신하지 말고 결핍, 약점, 피하고 싶은 일, 지키고 싶은 관계 중 적어도 두 가지를 행동으로 보여준다.",
  "최근 작품과 주인공 유형, 도입 방식, 사건 해결 방식, 주요 무대, 대립 구조, 장기 비밀이 비슷한지 비교한다. 이 가운데 세 가지 이상이 겹치면 소품과 제목만 바꾸지 말고 기획의 뼈대부터 다시 만든다.",
  "프롤로그는 설정 소개 외에 익숙한 장르의 즐거움, 주인공 개인의 작은 성취나 손실, 다른 인물과의 관계 변화라는 세 보상 중 적어도 두 가지를 실제 장면으로 제공한다.",
  "본편 1화와 2화까지 각각 구체적인 목표, 장르 보상, 관계 변화, 개인적 결과를 미리 계획한다. 거대한 왕국의 음모나 오래된 비밀만으로 다음 화를 유도하지 말고 주인공이 당장 해야 할 개인적인 선택을 남긴다."
]);

const STORYHEAVEN_NATURAL_KOREAN_POLICY = Object.freeze([
  "문장마다 드러난 주어와 생략된 주어가 서술어의 실제 행위 주체로 자연스러운지 확인한다. 사람과 생물은 다치거나 상처를 입을 수 있지만 집·건물·벽·도로·도구 같은 사물은 파손되거나 금이 가거나 무너진다고 쓴다. 원인, 행위자, 대상, 결과가 뒤섞인 번역투 문장은 쉬운 한국어로 다시 쓴다."
]);

export const STORYHEAVEN_DEFAULT_CONCEPT_POLICY = [
  ...STORYHEAVEN_DEFAULT_CONCEPT_POLICY_BASE,
  ...STORYHEAVEN_PREMISE_COHERENCE_POLICY,
  ...STORYHEAVEN_READER_APPEAL_POLICY,
  ...STORYHEAVEN_NATURAL_KOREAN_POLICY
].join(" ");

const STORYHEAVEN_LEGACY_CONCEPT_POLICIES = Object.freeze([
  "중학생부터 성인까지 자연스럽게 읽히는 한국어로 쓴다. 선택한 장르의 익숙한 즐거움과 한 문장으로 설명할 수 있는 새 규칙을 결합한다. 주인공이 매 화 선택하고 그 선택의 결과가 다음 화 갈등으로 이어지게 한다. 같은 도입법과 같은 종류의 끝맺음을 연속해서 반복하지 않는다.",
  STORYHEAVEN_DEFAULT_CONCEPT_POLICY_BASE.join(" "),
  [
    ...STORYHEAVEN_DEFAULT_CONCEPT_POLICY_BASE,
    "참신성은 설정값을 따르며, 기본 2에서는 익숙한 장르 문법과 인간적인 갈등을 중심에 두고 한 가지 분명한 차별점만 더한다. 서로 무관한 직업·사물·마법 규칙을 억지로 결합해 낯설게 만드는 방식은 피한다."
  ].join(" "),
  [
    ...STORYHEAVEN_DEFAULT_CONCEPT_POLICY_BASE,
    ...STORYHEAVEN_PREMISE_COHERENCE_POLICY
  ].join(" "),
  [
    ...STORYHEAVEN_DEFAULT_CONCEPT_POLICY_BASE,
    ...STORYHEAVEN_PREMISE_COHERENCE_POLICY,
    ...STORYHEAVEN_READER_APPEAL_POLICY
  ].join(" ")
]);

export function normalizeStoryHeavenConceptPolicy(value) {
  const policy = text(value, STORYHEAVEN_SERIAL_LIMITS.conceptPolicy);
  return !policy || STORYHEAVEN_LEGACY_CONCEPT_POLICIES.includes(policy)
    ? STORYHEAVEN_DEFAULT_CONCEPT_POLICY
    : policy;
}

const STORYHEAVEN_FIRST_EPISODE_QUALITY = Object.freeze({
  readerOrientation: 92,
  sceneVisualization: 88,
  openingGrip: 90,
  narrativeMomentum: 86,
  emotionalPayoff: 82,
  genrePromise: 88,
  curiosityAndHook: 92,
  characterAgency: 82,
  characterAttachment: 86,
  relationshipMomentum: 84,
  readerReward: 88,
  premiseAccessibility: 92,
  novelty: 70
});

export const STORYHEAVEN_PROSE_STYLE_QUALITY = Object.freeze({
  voiceAdherence: 90,
  dialogueCharacterization: 86,
  toneConsistency: 88,
  sentenceRhythm: 88
});

export const STORYHEAVEN_HUMOR_PROFILES = Object.freeze({
  none: Object.freeze({
    label: "웃음 없음",
    storyShare: 100,
    humorShare: 0,
    guidance: "농담과 희화화를 넣지 않는다. 긴장·성취·존엄·복수의 카타르시스와 여운으로 재미를 만든다."
  }),
  light: Object.freeze({
    label: "미소 중심",
    storyShare: 80,
    humorShare: 20,
    guidance: "본편의 인과와 감정을 우선하고, 인물 반응과 짧은 말맛으로 긴장 뒤에 가벼운 미소만 남긴다. 농담 때문에 사건을 멈추지 않는다."
  }),
  balanced: Object.freeze({
    label: "균형",
    storyShare: 60,
    humorShare: 40,
    guidance: "사건 진행과 웃음을 함께 움직인다. 한 회에 2~3개의 분명한 웃음 지점을 두되, 인물의 성격이나 갈등에서 자연스럽게 나오게 한다."
  }),
  "comedy-first": Object.freeze({
    label: "웃음 우선",
    storyShare: 35,
    humorShare: 65,
    guidance: "독자를 웃기는 것을 회차의 핵심 보상으로 삼는다. 장면마다 설정·상승·회수를 설계하고, 같은 농담과 과도한 설명을 반복하지 않는다."
  })
});

export const STORYHEAVEN_CREATIVE_CONTROL_DEFAULTS = Object.freeze({
  pace: 3,
  suspense: 3,
  curiosity: 4,
  surprise: 3,
  emotion: 3,
  romance: 2,
  action: 3,
  description: 3,
  humor: 2,
  novelty: 2
});

export const STORYHEAVEN_GENRE_PRESET_VERSION = "2026-08-30";
export const STORYHEAVEN_PROSE_STYLE_VERSION = "2026-08-30";

export const STORYHEAVEN_LONG_FANTASY_PRESETS = Object.freeze({
  "heroic-epic-adventure-v1": genrePreset("정통 영웅 모험", {
    fantasy: ["classic-fantasy"],
    "action-adventure": ["hero", "exploration"]
  }, {
    corePromise: "위험한 세계를 이동하며 임무·동료·강적을 만나고 선택의 대가로 영웅의 자격과 책임이 달라진다.",
    recurringRewards: ["탐험과 발견", "전투에서 드러나는 판단", "동료와 신뢰의 변화", "명예와 책임의 확대"],
    progressionRule: "힘의 등급보다 선택할 수 있는 책임, 동료, 이동 범위와 해결 방식이 누적되어 넓어진다.",
    arcVariationRule: "임무·추적·탐험·구출·방어·협상을 번갈아 사용하되 중심 욕망과 관계축을 유지한다.",
    forbiddenShortcuts: ["이유 없이 주인공을 숭배하는 조연", "전투력 등급만 올라가는 전투 목록", "매 아크 더 큰 신만 추가하는 확대"]
  }),
  "mythic-world-epic-v1": genrePreset("신화적 세계 대서사", {
    fantasy: ["mythic-world"],
    historical: ["historical-fantasy", "war"]
  }, {
    corePromise: "서로 다른 문화와 세력이 자기 논리로 움직이며 개인의 선택이 세계 질서와 큰 주제에 구체적인 결과를 남긴다.",
    recurringRewards: ["낯선 문화의 행동 원리 발견", "가치와 의무의 충돌", "정치적 선택의 파장", "세계 규모의 경이"],
    progressionRule: "고유명사 수가 아니라 인물이 이해하는 문화·동맹·책임과 세계에 미칠 수 있는 영향이 누적된다.",
    arcVariationRule: "여정·외교·전쟁·의식·생존·통치의 압력을 교차하며 각 세력의 독립 목적을 보존한다.",
    forbiddenShortcuts: ["고유명사와 연대기 나열", "현재 목표 없는 철학 대화", "신비하다는 이유로 생략한 인과"]
  }),
  "martial-fusion-fantasy-v1": genrePreset("무협 융합 판타지", {
    fantasy: ["oriental-fantasy"],
    "action-adventure": ["martial"]
  }, {
    corePromise: "수련과 대결로 실력이 축적되고 은원·문파·신념·책임이 강함을 어디에 쓸지 압박한다.",
    recurringRewards: ["수련 성과의 실전 증명", "기술의 공정한 응용", "강적과의 수 싸움", "은원과 세력 질서의 변화"],
    progressionRule: "경지 이름보다 기술의 이해, 대가, 평판, 적의 대응과 주인공의 선택지가 누적되어 변한다.",
    arcVariationRule: "수련·비무·호위·추적·문파 갈등·세력 협상을 교차하고 압도적 힘만으로 결말을 내지 않는다.",
    forbiddenShortcuts: ["이름만 바뀌는 경지 상승", "모든 갈등의 압도적 힘 해결", "무협과 서양 판타지의 장식적 병치"]
  }),
  "game-progression-adventure-v1": genrePreset("게임 모험 성장", {
    fantasy: ["game-system"],
    "action-adventure": ["exploration"]
  }, {
    corePromise: "분명한 목표와 규칙 아래 작은 성취가 능력·관계·지위와 다음 선택지를 누적해서 바꾼다.",
    recurringRewards: ["퀘스트 해결과 실용적 보상", "희귀한 발견", "기술 숙련과 응용", "동료 협력과 세력 확장"],
    progressionRule: "수치 상승은 반드시 새로운 행동, 관계, 경제적 선택 또는 사회적 결과로 체감되게 한다.",
    arcVariationRule: "탐험·제작·거래·협동·경쟁·방어를 번갈아 사용하며 우연한 히든 보상에 의존하지 않는다.",
    forbiddenShortcuts: ["상태창이 장면을 대신하는 설명", "사용 결과 없는 보상 수치", "우연한 히든 보상의 연속"]
  })
});

export const STORYHEAVEN_PROSE_STYLES = Object.freeze({
  "light-witty-v1": proseStyle("가볍고 유쾌한 몰입형", {
    narratorDistance: "주인공의 판단과 감각에 가까운 제한적 서술을 유지한다.",
    sentenceRhythm: "짧고 명확한 행동문을 기본으로 하고 선택의 감정적 결과에는 한 호흡의 여유를 준다.",
    vocabulary: "중학생도 문맥에서 바로 이해할 생활어와 정확한 보통말을 우선한다.",
    dialogueRange: [30, 48],
    humorSource: "붙인 농담이 아니라 욕망, 허점, 체면과 관계의 엇갈림에서 웃음을 만든다.",
    descriptionRule: "행동과 판단을 바꾸는 구체물만 짧게 골라 보여준다.",
    emotionRule: "감정을 선언하기 전에 반응, 선택, 머뭇거림과 관계 변화를 보여준다.",
    forbiddenHabits: ["매 문단 농담", "진지한 손실을 즉시 농담으로 무효화", "인터넷 유행어 남용", "가벼움과 무책임의 혼동"]
  }),
  "serious-grand-v1": proseStyle("진지하고 웅장한 서사형", {
    narratorDistance: "인물에 밀착하되 선택의 결과가 역사와 세계에 미치는 무게를 필요한 순간에 넓혀 보여준다.",
    sentenceRhythm: "평상시에는 절제하고 결정·전투·상실의 핵심 순간에만 문장 호흡을 확장한다.",
    vocabulary: "정확한 보통말을 중심으로 하고 한자어와 고어는 시대와 인물에 꼭 필요할 때만 쓴다.",
    dialogueRange: [22, 38],
    humorSource: "긴장을 무너뜨리지 않는 건조한 반응과 관계의 짧은 숨구멍으로 제한한다.",
    descriptionRule: "추상적인 장엄함 대신 규모, 거리, 소리, 군중과 물자의 변화로 웅장함을 증명한다.",
    emotionRule: "큰 선언보다 감당해야 할 책임, 포기와 행동의 무게로 감정을 드러낸다.",
    forbiddenHabits: ["모든 문장의 비장함", "뜻이 흐린 수사", "철학 대사 남발", "과도한 감탄과 운명론"]
  }),
  "clear-adventure-v1": proseStyle("담백하고 선명한 모험형", {
    narratorDistance: "행동과 선택을 빠르게 읽을 수 있는 제한적 서술을 유지한다.",
    sentenceRhythm: "원인·행동·결과를 선명하게 잇고 장면마다 핵심 이미지 하나만 남긴다.",
    vocabulary: "짧고 구체적인 동사와 공간어를 우선하고 장식적인 추상어를 피한다.",
    dialogueRange: [25, 42],
    humorSource: "인물 성격과 목적 차이가 드러나는 짧은 반응에서만 웃음을 만든다.",
    descriptionRule: "이동, 장애물, 거리와 행동 결과를 재구성할 만큼만 묘사한다.",
    emotionRule: "감정은 선택 속도, 시선, 거리와 행동의 변화로 간결하게 보여준다.",
    forbiddenHabits: ["보고서 문장", "동작 목록", "감정 없는 속도전", "장면마다 같은 짧은 호흡"]
  }),
  "dark-tense-v1": proseStyle("어둡고 긴장감 있는 몰입형", {
    narratorDistance: "불확실한 정보와 시점 인물의 감각에 가까이 머물되 독자가 공간과 원인을 잃지 않게 한다.",
    sentenceRhythm: "짧은 압박과 긴 관찰을 교차해 긴장과 이해의 호흡을 함께 만든다.",
    vocabulary: "모호한 공포 형용사보다 눈에 보이는 변화와 구체적인 위험을 우선한다.",
    dialogueRange: [18, 35],
    humorSource: "인물이 공포를 견디기 위한 방어 반응으로만 드물게 사용한다.",
    descriptionRule: "안전했던 기준이 어떻게 어긋났는지 비교 가능한 감각과 물체로 보여준다.",
    emotionRule: "두려움을 이름 붙이기보다 잘못된 판단, 망설임과 신체 행동의 변화로 보여준다.",
    forbiddenHabits: ["모호한 어둠 반복", "피 냄새와 심장 박동 반복", "잔혹함을 깊이로 착각", "사실을 숨겨 만든 가짜 반전"]
  })
});

const STORYHEAVEN_LONG_FANTASY_RANDOM_WEIGHTS = Object.freeze([
  ["heroic-epic-adventure-v1", 30],
  ["mythic-world-epic-v1", 15],
  ["martial-fusion-fantasy-v1", 20],
  ["game-progression-adventure-v1", 35]
]);
const STORYHEAVEN_PROSE_STYLE_IDS = Object.freeze(Object.keys(STORYHEAVEN_PROSE_STYLES));

export function resolveStoryHeavenGenrePreset(input = {}, { random = Math.random } = {}) {
  const requestedId = String(input.genrePresetId || input.genrePreset?.requestedId || "manual").trim();
  const suppliedResolvedId = String(input.resolvedGenrePresetId || input.genrePreset?.resolvedId || "").trim();
  if (requestedId === "manual") {
    return { ok: true, value: { requestedId: "manual", resolvedId: "manual", version: STORYHEAVEN_GENRE_PRESET_VERSION, label: "직접 설정" } };
  }
  const resolvedId = requestedId === "curated-long-fantasy-random"
    ? (STORYHEAVEN_LONG_FANTASY_PRESETS[suppliedResolvedId] ? suppliedResolvedId : weightedChoice(STORYHEAVEN_LONG_FANTASY_RANDOM_WEIGHTS, random))
    : requestedId;
  const profile = STORYHEAVEN_LONG_FANTASY_PRESETS[resolvedId];
  if (!profile) return { ok: false, error: "serial_genre_preset_invalid" };
  return {
    ok: true,
    value: {
      requestedId,
      resolvedId,
      version: STORYHEAVEN_GENRE_PRESET_VERSION,
      ...profile
    }
  };
}

export function resolveStoryHeavenProseStyle(input = {}, { random = Math.random } = {}) {
  const requestedId = String(input.proseStyleId || input.proseStyle?.requestedId || "").trim();
  if (!requestedId) return { ok: true, value: null };
  const suppliedResolvedId = String(input.resolvedProseStyleId || input.proseStyle?.resolvedId || "").trim();
  const resolvedId = requestedId === "random"
    ? (STORYHEAVEN_PROSE_STYLES[suppliedResolvedId]
      ? suppliedResolvedId
      : STORYHEAVEN_PROSE_STYLE_IDS[Math.min(STORYHEAVEN_PROSE_STYLE_IDS.length - 1, Math.max(0, Math.floor(safeRandom(random) * STORYHEAVEN_PROSE_STYLE_IDS.length)))])
    : requestedId;
  const profile = STORYHEAVEN_PROSE_STYLES[resolvedId];
  if (!profile) return { ok: false, error: "serial_prose_style_invalid" };
  return {
    ok: true,
    value: {
      requestedId,
      resolvedId,
      version: STORYHEAVEN_PROSE_STYLE_VERSION,
      ...profile
    }
  };
}

const STORYHEAVEN_CREATIVE_CONTROL_KEYS = Object.freeze(Object.keys(STORYHEAVEN_CREATIVE_CONTROL_DEFAULTS));
const STORYHEAVEN_CREATIVE_PRESETS = new Set(["balanced", "fast", "emotional", "custom"]);

export const STORYHEAVEN_SERIAL_STORY_CONTROL = Object.freeze({
  visibilities: Object.freeze(["public", "private", "archived"]),
  continuationModes: Object.freeze(["auto", "manual", "paused", "ended"]),
  operatorNoteMax: 1_000
});

export function validateStoryHeavenSerialStoryControl(input = {}) {
  const errors = [];
  const visibility = String(input.visibility || "").trim();
  const continuationMode = String(input.continuationMode || "").trim();
  const operatorNote = text(input.operatorNote, STORYHEAVEN_SERIAL_STORY_CONTROL.operatorNoteMax);
  if (!STORYHEAVEN_SERIAL_STORY_CONTROL.visibilities.includes(visibility)) {
    errors.push(fieldError("visibility", "serial_story_visibility_invalid"));
  }
  if (!STORYHEAVEN_SERIAL_STORY_CONTROL.continuationModes.includes(continuationMode)) {
    errors.push(fieldError("continuationMode", "serial_story_continuation_mode_invalid"));
  }
  if (visibility !== "public" && continuationMode === "auto") {
    errors.push(fieldError("continuationMode", "serial_private_story_auto_invalid"));
  }
  if (visibility === "archived" && continuationMode !== "ended") {
    errors.push(fieldError("continuationMode", "serial_archived_story_must_end"));
  }
  return { ok: errors.length === 0, errors, control: { visibility, continuationMode, operatorNote } };
}

export function validateStoryHeavenSerialSchedule(input = {}, { random = Math.random } = {}) {
  const errors = [];
  const genrePreset = resolveStoryHeavenGenrePreset(input, { random });
  const proseStyle = resolveStoryHeavenProseStyle(input, { random });
  const presetSelection = genrePreset.ok && genrePreset.value.resolvedId !== "manual"
    ? genrePreset.value
    : null;
  const genre = validateSerialGenreSelection(
    presetSelection ? Object.keys(presetSelection.subgenresByGenre) : input.primaryGenres || input.primaryGenre,
    presetSelection ? presetSelection.subgenresByGenre : input.subgenresByGenre || input.subgenres,
    { random }
  );
  const legacyCadence = Number(input.cadenceDays) * 1_440;
  const cadenceMinutes = integer(
    input.cadenceMinutes ?? (Number.isFinite(legacyCadence) ? legacyCadence : undefined),
    STORYHEAVEN_SERIAL_LIMITS.cadenceMinutesMin,
    STORYHEAVEN_SERIAL_LIMITS.cadenceMinutesMax,
    120
  );
  const openingPilotMode = Object.values(STORYHEAVEN_OPENING_PILOT_MODES).includes(input.openingPilotMode)
    ? input.openingPilotMode
    : STORYHEAVEN_OPENING_PILOT_MODES.incubation;
  const openingPilotApprovalMode = Object.values(STORYHEAVEN_OPENING_PILOT_APPROVAL_MODES).includes(input.openingPilotApprovalMode)
    ? input.openingPilotApprovalMode
    : STORYHEAVEN_OPENING_PILOT_APPROVAL_MODES.automatic;
  const requestedTargetEpisodeCount = integer(
    input.targetEpisodeCount,
    STORYHEAVEN_SERIAL_LIMITS.targetEpisodeCountMin,
    STORYHEAVEN_SERIAL_LIMITS.targetEpisodeCountMax,
    1
  );
  const targetEpisodeCount = openingPilotMode === STORYHEAVEN_OPENING_PILOT_MODES.incubation
    ? Math.max(3, requestedTargetEpisodeCount)
    : requestedTargetEpisodeCount;
  const totalVolumes = integer(
    input.totalVolumes ?? input.volumeCount,
    STORYHEAVEN_SERIAL_LIMITS.seriesVolumeCountMin,
    STORYHEAVEN_SERIAL_LIMITS.seriesVolumeCountMax,
    10
  );
  const episodesPerVolume = integer(
    input.episodesPerVolume,
    STORYHEAVEN_SERIAL_LIMITS.episodesPerVolumeMin,
    STORYHEAVEN_SERIAL_LIMITS.episodesPerVolumeMax,
    25
  );
  const continuationBatchCount = integer(
    input.continuationBatchCount,
    STORYHEAVEN_SERIAL_LIMITS.continuationBatchCounts[0],
    STORYHEAVEN_SERIAL_LIMITS.continuationBatchCounts.at(-1),
    1
  );
  const rawTargetEpisodeCount = input.targetEpisodeCount === undefined || input.targetEpisodeCount === null
    ? 1
    : Number(input.targetEpisodeCount);
  const rawTotalVolumes = input.totalVolumes === undefined && input.volumeCount === undefined
    ? 10
    : Number(input.totalVolumes ?? input.volumeCount);
  const rawEpisodesPerVolume = input.episodesPerVolume === undefined || input.episodesPerVolume === null
    ? 25
    : Number(input.episodesPerVolume);
  const rawContinuationBatchCount = input.continuationBatchCount === undefined || input.continuationBatchCount === null
    ? 1
    : Number(input.continuationBatchCount);
  const humorIntensity = String(input.humorIntensity || "light").trim();
  const creativeControls = normalizeStoryHeavenCreativeControls(input.creativeControls, humorIntensity);
  const narrativeDirection = resolveNarrativeDirection(input, proseStyle.value, creativeControls.values.humor);
  const effectiveHumor = narrativeDirection.value?.effectiveHumorLevel ?? creativeControls.values.humor;
  const effectiveControls = { ...creativeControls.values, humor: effectiveHumor };
  const normalizedHumorIntensity = humorIntensityForLevel(effectiveHumor);
  const humorProfile = STORYHEAVEN_HUMOR_PROFILES[normalizedHumorIntensity];
  const targetAge = ["all", "teen"].includes(input.targetAge) ? input.targetAge : "teen";
  const publicationMode = ["test_private", "auto_public"].includes(input.publicationMode)
    ? input.publicationMode
    : "test_private";
  const conceptPolicy = normalizeStoryHeavenConceptPolicy(input.conceptPolicy);
  if (!genrePreset.ok) errors.push(fieldError("genrePresetId", genrePreset.error));
  if (!proseStyle.ok) errors.push(fieldError("proseStyleId", proseStyle.error));
  if (!narrativeDirection.ok) errors.push(fieldError("narrativeDirectionId", narrativeDirection.error));
  if (!genre.ok) errors.push(fieldError("subgenres", genre.error));
  if (!Number.isInteger(rawTargetEpisodeCount)
    || rawTargetEpisodeCount < STORYHEAVEN_SERIAL_LIMITS.targetEpisodeCountMin
    || rawTargetEpisodeCount > STORYHEAVEN_SERIAL_LIMITS.targetEpisodeCountMax) {
    errors.push(fieldError("targetEpisodeCount", "serial_target_episode_count_invalid"));
  }
  if (!Number.isInteger(rawTotalVolumes)
    || rawTotalVolumes < STORYHEAVEN_SERIAL_LIMITS.seriesVolumeCountMin
    || rawTotalVolumes > STORYHEAVEN_SERIAL_LIMITS.seriesVolumeCountMax) {
    errors.push(fieldError("totalVolumes", "serial_series_volume_count_invalid"));
  }
  if (!Number.isInteger(rawEpisodesPerVolume)
    || rawEpisodesPerVolume < STORYHEAVEN_SERIAL_LIMITS.episodesPerVolumeMin
    || rawEpisodesPerVolume > STORYHEAVEN_SERIAL_LIMITS.episodesPerVolumeMax) {
    errors.push(fieldError("episodesPerVolume", "serial_episodes_per_volume_invalid"));
  }
  if (!STORYHEAVEN_SERIAL_LIMITS.continuationBatchCounts.includes(rawContinuationBatchCount)) {
    errors.push(fieldError("continuationBatchCount", "serial_continuation_batch_count_invalid"));
  }
  if (input.humorIntensity !== undefined && !STORYHEAVEN_HUMOR_PROFILES[humorIntensity]) {
    errors.push(fieldError("humorIntensity", "serial_humor_intensity_invalid"));
  }
  if (!creativeControls.valid) errors.push(fieldError("creativeControls", "serial_creative_controls_invalid"));
  if (conceptPolicy.length < 30) errors.push(fieldError("conceptPolicy", "concept_policy_too_short"));
  return {
    ok: errors.length === 0,
    errors,
    schedule: {
      name: genre.ok ? `${genrePreset.value?.label && genrePreset.value.resolvedId !== "manual" ? genrePreset.value.label : genre.primaryLabels.join(" × ")} 자동 연재` : "자동 연재",
      primaryGenre: genre.primaryGenre,
      primaryGenreLabel: genre.primaryLabel || "",
      primaryGenres: genre.primaryGenres || [],
      primaryGenreLabels: genre.primaryLabels || [],
      subgenres: genre.subgenres,
      subgenreLabels: genre.subgenreLabels || [],
      subgenresByGenre: genre.subgenresByGenre || {},
      subgenreLabelsByGenre: genre.subgenreLabelsByGenre || {},
      genrePool: genre.ok ? [...genre.primaryLabels, ...genre.subgenreLabels] : [],
      cadenceMinutes,
      cadenceDays: Math.max(1, Math.ceil(cadenceMinutes / 1_440)),
      targetEpisodeCount,
      openingPilotMode,
      openingPilotApprovalMode,
      seriesPlan: seriesPlan(totalVolumes, episodesPerVolume),
      continuationBatchCount,
      maxActiveSerials: 1,
      targetAge,
      publicationMode,
      conceptPolicy,
      genrePreset: genrePreset.ok ? genrePreset.value : null,
      proseStyle: proseStyle.ok ? proseStyle.value : null,
      narrativeDirection: narrativeDirection.value || null,
      creativeControls: {
        ...effectiveControls,
        preset: creativeControls.preset,
        humorIntensity: humorProfile ? normalizedHumorIntensity : "light",
        humorLabel: humorProfile?.label || STORYHEAVEN_HUMOR_PROFILES.light.label,
        humorGuidance: humorProfile?.guidance || STORYHEAVEN_HUMOR_PROFILES.light.guidance,
        storyShare: humorProfile?.storyShare || STORYHEAVEN_HUMOR_PROFILES.light.storyShare,
        humorShare: humorProfile?.humorShare ?? STORYHEAVEN_HUMOR_PROFILES.light.humorShare,
        guidance: storyHeavenCreativeControlGuidance(effectiveControls)
      },
      randomized: {
        ...(genre.randomized || { primaryGenre: false, subgenres: false }),
        genrePreset: genrePreset.value?.requestedId === "curated-long-fantasy-random",
        proseStyle: proseStyle.value?.requestedId === "random"
      }
    }
  };
}

function genrePreset(label, subgenresByGenre, experience) {
  return Object.freeze({
    label,
    subgenresByGenre: Object.freeze(Object.fromEntries(Object.entries(subgenresByGenre)
      .map(([key, values]) => [key, Object.freeze([...values])]))),
    experience: Object.freeze({
      ...experience,
      recurringRewards: Object.freeze([...experience.recurringRewards]),
      forbiddenShortcuts: Object.freeze([...experience.forbiddenShortcuts])
    })
  });
}

function proseStyle(label, lockedStyle) {
  return Object.freeze({
    label,
    lockedStyle: Object.freeze({
      ...lockedStyle,
      dialogueRange: Object.freeze([...lockedStyle.dialogueRange]),
      forbiddenHabits: Object.freeze([...lockedStyle.forbiddenHabits])
    })
  });
}

function weightedChoice(entries, random) {
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let cursor = safeRandom(random) * total;
  for (const [id, weight] of entries) {
    cursor -= weight;
    if (cursor < 0) return id;
  }
  return entries.at(-1)[0];
}

function safeRandom(random) {
  const value = Number(typeof random === "function" ? random() : 0);
  return Number.isFinite(value) ? Math.min(0.999999999, Math.max(0, value)) : 0;
}

export function normalizeStoryHeavenCreativeControls(input, legacyHumorIntensity) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const values = {};
  let valid = true;
  for (const key of STORYHEAVEN_CREATIVE_CONTROL_KEYS) {
    const fallback = key === "humor"
      ? humorLevelForIntensity(legacyHumorIntensity)
      : STORYHEAVEN_CREATIVE_CONTROL_DEFAULTS[key];
    const raw = source[key] === undefined || source[key] === null || source[key] === ""
      ? fallback
      : Number(source[key]);
    const minimum = key === "humor" ? 0 : 1;
    if (!Number.isInteger(raw) || raw < minimum || raw > 5) valid = false;
    values[key] = Math.max(minimum, Math.min(5, Number.isFinite(raw) ? Math.round(raw) : fallback));
  }
  const preset = STORYHEAVEN_CREATIVE_PRESETS.has(String(source.preset || ""))
    ? String(source.preset)
    : "balanced";
  return { valid, values, preset };
}

function humorLevelForIntensity(value) {
  if (value === "none") return 0;
  if (value === "comedy-first") return 5;
  if (value === "balanced") return 3;
  return 2;
}

function humorIntensityForLevel(value) {
  if (value === 0) return "none";
  if (value >= 4) return "comedy-first";
  if (value >= 3) return "balanced";
  return "light";
}

export function storyHeavenCreativeControlGuidance(values) {
  return {
    pace: `전개 속도 ${values.pace}/5: 낮을수록 여운과 탐색을 허용하고, 높을수록 사건과 선택의 간격을 줄이되 인과를 생략하지 않는다.`,
    suspense: `긴장 ${values.suspense}/5: 위험과 불확실성의 압력을 조절하고 매 장면을 같은 고조 상태로 만들지 않는다.`,
    curiosity: `호기심 ${values.curiosity}/5: 독자가 답을 알고 싶은 인과 질문의 밀도를 조절하고 공정한 단서를 함께 둔다.`,
    surprise: `반전 ${values.surprise}/5: 예상 전환의 빈도와 크기를 조절하되 사전 단서 없는 임의 반전을 금지한다.`,
    emotion: `감정 진폭 ${values.emotion}/5: 인물 선택의 정서적 대가와 회수 강도를 조절한다.`,
    romance: `관계·로맨스 ${values.romance}/5: 관계 변화가 차지하는 장면 비중을 조절하며 선택 장르의 약속을 침범하지 않는다.`,
    action: `액션 ${values.action}/5: 물리적 충돌과 즉각적 행동 보상의 빈도를 조절하고 공간 인과를 유지한다.`,
    description: `묘사 밀도 ${values.description}/5: 독자가 장면을 그릴 구체물과 감각의 양을 조절하되 장식적 나열을 피한다.`,
    humor: values.humor === 0 ? STORYHEAVEN_HUMOR_PROFILES.none.guidance
      : `웃음 ${values.humor}/5: 작품 방향과 장면의 감정을 지키는 범위에서 인물과 상황의 웃음을 조절한다. 웃음 개수나 분량 비율을 채우지 않는다.`,
    novelty: noveltyGuidance(values.novelty)
  };
}

function noveltyGuidance(value) {
  const level = Math.max(1, Math.min(5, Number(value) || STORYHEAVEN_CREATIVE_CONTROL_DEFAULTS.novelty));
  return ({
    1: "참신성 1/5 · 익숙함 우선: 검증된 장르 문법, 친숙한 역할과 갈등을 중심으로 쓰고 차별점은 인물 관계나 선택의 결과 한 가지에만 둔다. 낯선 소재 결합과 새 규칙 증식을 피한다.",
    2: "참신성 2/5 · 절제된 차별화: 독자가 바로 알아볼 장르 구조를 약 80% 유지하고, 작품을 구분할 한 가지 규칙·관계·대가만 선명하게 더한다. 서로 무관한 직업·사물·마법을 제목용으로 억지 결합하지 않는다.",
    3: "참신성 3/5 · 균형: 익숙한 장르 엔진 위에 중심 규칙 하나와 그로 인한 예상 밖의 결과를 더하되, 인물의 현실적인 욕망과 이해하기 쉬운 갈등을 기준점으로 유지한다.",
    4: "참신성 4/5 · 독창적: 드문 소재나 규칙 조합을 허용하지만 독자가 붙잡을 친숙한 목표, 감정, 장르 보상을 먼저 제시하고 모든 낯선 요소에 인과적 필요를 부여한다.",
    5: "참신성 5/5 · 실험적: 형식과 소재의 과감한 조합을 허용하되 무작위 기괴함은 금지한다. 실험은 인물의 선택과 반복 가능한 연재 갈등을 더 강하게 만들 때만 사용한다."
  })[level];
}

function seriesPlan(totalVolumes, episodesPerVolume) {
  const volumeCount = Math.max(
    STORYHEAVEN_SERIAL_LIMITS.seriesVolumeCountMin,
    Math.min(STORYHEAVEN_SERIAL_LIMITS.seriesVolumeCountMax, Number(totalVolumes || 10))
  );
  const volumeEpisodeCount = Math.max(
    STORYHEAVEN_SERIAL_LIMITS.episodesPerVolumeMin,
    Math.min(STORYHEAVEN_SERIAL_LIMITS.episodesPerVolumeMax, Number(episodesPerVolume || 25))
  );
  return {
    totalVolumes: volumeCount,
    episodesPerVolume: volumeEpisodeCount,
    totalMainEpisodes: volumeCount * volumeEpisodeCount,
    prologueRequired: true,
    prologueEpisodeNo: 1,
    firstMainEpisodeNo: 2,
    firstMainEpisodeLabel: "본편 1화",
    planningRule: `프롤로그 1편 뒤에 본편 ${volumeCount}권, 권당 ${volumeEpisodeCount}화, 총 본편 ${volumeCount * volumeEpisodeCount}화를 버틸 장편 구조로 설계한다.`
  };
}

export function storyHeavenSeriesPosition(episodeNoValue, planValue = {}) {
  const plan = seriesPlan(planValue.totalVolumes, planValue.episodesPerVolume);
  const episodeNo = integer(episodeNoValue, 1, plan.totalMainEpisodes + 1, null);
  if (episodeNo === null) throw new Error("serial_series_episode_out_of_range");
  if (episodeNo === 1) {
    return { episodeNo, isPrologue: true, mainEpisodeNo: null, volumeNo: 1, episodeWithinVolume: 0, plan };
  }
  const mainEpisodeNo = episodeNo - 1;
  return {
    episodeNo,
    isPrologue: false,
    mainEpisodeNo,
    volumeNo: Math.ceil(mainEpisodeNo / plan.episodesPerVolume),
    episodeWithinVolume: ((mainEpisodeNo - 1) % plan.episodesPerVolume) + 1,
    plan
  };
}

export function buildStoryHeavenArcScope(firstEpisodeNoValue, planValue = {}, architectureValue = {}) {
  const position = storyHeavenSeriesPosition(firstEpisodeNoValue, planValue);
  const { plan, volumeNo } = position;
  const volumeStartInternalEpisode = ((volumeNo - 1) * plan.episodesPerVolume) + 2;
  const volumeEndInternalEpisode = (volumeNo * plan.episodesPerVolume) + 1;
  const remaining = volumeEndInternalEpisode - position.episodeNo + 1;
  let episodeCount = Math.min(STORYHEAVEN_SERIAL_LIMITS.episodesPerArcMax, remaining);
  const tail = remaining - episodeCount;
  if (tail > 0 && tail < STORYHEAVEN_SERIAL_LIMITS.episodesPerArcMin) {
    episodeCount -= STORYHEAVEN_SERIAL_LIMITS.episodesPerArcMin - tail;
  }
  const allowShortBoundaryTail = episodeCount < STORYHEAVEN_SERIAL_LIMITS.episodesPerArcMin;
  const architecture = object(architectureValue);
  const volume = array(architecture.volumePlan).find((item) => Number(item?.volumeNo) === volumeNo) || null;
  const relevantLongReveals = array(architecture.longReveals).filter((item) => (
    Number(item?.seedVolume) === 0 && position.episodeNo === 1
  ) || Number(item?.seedVolume) === volumeNo
    || Number(item?.payoffVolume) === volumeNo
    || array(item?.deepenVolumes).map(Number).includes(volumeNo));
  return {
    firstEpisodeNo: position.episodeNo,
    lastEpisodeNo: position.episodeNo + episodeCount - 1,
    episodeCount,
    volumeNo,
    volumeStartInternalEpisode,
    volumeEndInternalEpisode,
    includesPrologue: position.isPrologue,
    allowShortBoundaryTail,
    volume,
    relevantLongReveals
  };
}

export function validateStoryHeavenEpisodeRun(input = {}) {
  const errors = [];
  const episodeNo = integer(input.episodeNo, 1, STORYHEAVEN_SERIAL_LIMITS.internalEpisodeNoMax, null);
  const releaseAt = input.releaseAt ? new Date(input.releaseAt) : null;
  const notes = text(input.notes, 1_000);
  if (input.episodeNo !== undefined && episodeNo === null) errors.push(fieldError("episodeNo", "invalid_episode_number"));
  if (releaseAt && Number.isNaN(releaseAt.getTime())) errors.push(fieldError("releaseAt", "invalid_release_time"));
  return {
    ok: errors.length === 0,
    errors,
    request: { episodeNo, releaseAt: releaseAt?.toISOString() || null, notes }
  };
}

export function validateStoryHeavenContinuationRequest(input = {}) {
  const rawBatchCount = input.batchCount === undefined || input.batchCount === null
    ? 1
    : Number(input.batchCount);
  const batchCount = integer(
    input.batchCount,
    STORYHEAVEN_SERIAL_LIMITS.continuationBatchCounts[0],
    STORYHEAVEN_SERIAL_LIMITS.continuationBatchCounts.at(-1),
    1
  );
  const notes = text(input.notes, 1_000);
  const errors = [];
  if (!STORYHEAVEN_SERIAL_LIMITS.continuationBatchCounts.includes(rawBatchCount)) {
    errors.push(fieldError("batchCount", "serial_continuation_batch_count_invalid"));
  }
  return {
    ok: errors.length === 0,
    errors,
    request: { batchCount, notes }
  };
}

export function normalizeStoryHeavenSerialWorkerResult(jobTypeValue, value, options = {}) {
  const jobType = String(jobTypeValue || "").trim();
  if (!JOB_TYPES.has(jobType)) throw new Error("serial_unknown_job_type");
  const source = object(value);
  if (jobType === "concept_candidates") return { candidates: normalizeConceptCandidates(source) };
  if (jobType === "concept_selection") {
    const suppliedCandidates = normalizeConceptCandidates({
      candidates: object(options.payload).developmentCandidates
    });
    return normalizeConcept({
      ...source,
      developmentRoom: {
        ...object(source.developmentRoom),
        candidates: suppliedCandidates
      }
    }, options);
  }
  if (jobType === "concept_gate") return normalizeConcept(source, options);
  if (jobType === "voice_sample") return normalizeVoiceSample(source);
  if (jobType === "voice_review") return normalizeVoiceReview(source, options);
  if (jobType === "build_bible") return normalizeBible(source, options);
  if (jobType === "replan_arc") return normalizeArcReplan(source, options);
  if (jobType === "build_arc") return normalizeArc(source, options);
  if (jobType === "build_episode_card") return normalizeEpisodeCard(source, options);
  if (jobType === "revise_episode_card") return normalizeEpisodeCard(source, options);
  if (jobType === "write_draft") return normalizeDraft(source, false, options);
  if (jobType === "rewrite_draft") return normalizeDraft(source, true, options);
  if (jobType === "line_polish") return normalizeLinePolish(source, options);
  if (jobType === "editorial_critique") return normalizeEditorialCritique(source, options);
  return normalizeEditorialReview(source, options);
}

export function analyzeStoryHeavenSerialDraft(input = {}, continuity = {}) {
  const title = text(input.title, 120);
  const summary = text(input.summary, 1_000);
  const body = text(input.body, 80_000, { preserveNewlines: true });
  const paragraphs = body.split(/\n{2,}/u).map((item) => item.trim()).filter(Boolean);
  const characterCount = [...body.replace(/\s/gu, "")].length;
  const sentences = body
    .split(/(?<=[.!?。！？’”])\s+/u)
    .map((item) => item.replace(/\s+/gu, " ").trim())
    .filter(Boolean);
  const errors = [];
  const warnings = [];

  if (!title) errors.push(issue("title_required", "회차 제목이 없습니다."));
  if (summary.length < 20) errors.push(issue("summary_too_short", "회차 소개가 20자보다 짧습니다."));
  if (characterCount < STORYHEAVEN_SERIAL_LIMITS.draftCharactersMin) {
    errors.push(issue("body_too_short", `본문이 ${STORYHEAVEN_SERIAL_LIMITS.draftCharactersMin.toLocaleString("ko-KR")}자보다 짧습니다.`));
  }
  if (characterCount > STORYHEAVEN_SERIAL_LIMITS.draftCharactersMax) {
    errors.push(issue("body_too_long", `본문이 ${STORYHEAVEN_SERIAL_LIMITS.draftCharactersMax.toLocaleString("ko-KR")}자를 넘습니다.`));
  }
  if (paragraphs.length < 8) errors.push(issue("paragraphs_too_few", "문단이 8개보다 적습니다."));
  if (/<\/?(?:script|iframe|object|embed|style)\b|javascript\s*:/iu.test(body)) {
    errors.push(issue("executable_markup", "실행 가능한 마크업이 포함되어 있습니다."));
  }
  const foreignScriptRuns = findForeignScriptRuns(body);
  if (foreignScriptRuns.length) {
    errors.push(issue(
      "foreign_script_text",
      "한국어 본문에 설명 없이 삽입된 외국 문자 표현이 있습니다. 자연스러운 한국어로 고쳐야 합니다.",
      foreignScriptRuns.slice(0, 10)
    ));
  }

  const compact = value => value.normalize("NFC").replace(/[\s\p{P}]+/gu, "");
  for (const prior of continuity?.installments || []) {
    const ending = compact(prior.endingExcerpt || "");
    const repeated = paragraphs.filter(p => compact(p).length >= 40 && ending.includes(compact(p)));
    if (repeated.length) warnings.push(issue("previous_episode_repeat",
      `이전 원고(${prior.episodeNo}번째)의 문단이 반복됩니다. 의도한 회상인지 확인하세요.`, repeated.slice(0, 2)));
  }
  const longSentences = sentences
    .map((sentence, index) => ({ index: index + 1, length: [...sentence].length, sentence }))
    .filter((entry) => entry.length > 130);
  if (longSentences.length) warnings.push(issue("long_sentences", "130자를 넘는 문장이 있습니다.", longSentences.slice(0, 5)));

  const translatedPatterns = [
    [/되어졌/gu, "되어졌"],
    [/에 의하여|에 의해/gu, "에 의해"],
    [/하는 것을 볼 수 있/gu, "하는 것을 볼 수 있다"],
    [/가지고 있었/gu, "가지고 있었다"]
  ];
  for (const [pattern, label] of translatedPatterns) {
    const count = [...body.matchAll(pattern)].length;
    if (count) warnings.push(issue("translationese", `번역투로 읽힐 수 있는 '${label}' 표현이 ${count}번 있습니다.`));
  }

  const oldNumberPatterns = [
    /(?:여덟|열한|열두|열세|스무|서른|마흔) (?:초|분|시간|년|해|살|층)/gu,
    /(?:두|세|네|다섯) (?:시간|년|해|살|층)/gu
  ];
  const numberStyleCount = oldNumberPatterns.reduce((sum, pattern) => sum + [...body.matchAll(pattern)].length, 0);
  if (numberStyleCount) errors.push(issue("number_style", `시간·기간·층수 ${numberStyleCount}곳을 11년, 8초 같은 숫자 표기로 고쳐야 합니다.`));

  const semanticPredicateMismatches = findSemanticPredicateMismatches(sentences);
  if (semanticPredicateMismatches.length) {
    errors.push(issue(
      "semantic_predicate_mismatch",
      "사물이나 장소에 생물의 부상 서술어를 사용한 문장이 있습니다. 행위 주체와 서술어를 자연스러운 한국어로 다시 써야 합니다.",
      semanticPredicateMismatches.slice(0, 5)
    ));
  }

  const endingCounts = new Map();
  for (const sentence of sentences) {
    const ending = sentence.replace(/[.!?。！？’”]+$/gu, "").slice(-2);
    if (ending) endingCounts.set(ending, (endingCounts.get(ending) || 0) + 1);
  }
  const repeatedEnding = [...endingCounts.entries()].sort((a, b) => b[1] - a[1])[0] || ["", 0];
  const repeatedEndingRatio = sentences.length ? repeatedEnding[1] / sentences.length : 0;
  if (sentences.length >= 10 && repeatedEndingRatio > 0.45) {
    warnings.push(issue("repeated_endings", `문장 끝 '${repeatedEnding[0]}'의 반복 비율이 높습니다.`));
  }

  const score = Math.max(0, 100 - errors.length * 25 - warnings.length * 5);
  return {
    passed: errors.length === 0,
    score,
    characterCount,
    paragraphCount: paragraphs.length,
    sentenceCount: sentences.length,
    estimatedReadMinutes: Math.max(1, Math.ceil(characterCount / 500)),
    longestSentence: Math.max(0, ...sentences.map((sentence) => [...sentence].length)),
    repeatedEndingRatio: Number(repeatedEndingRatio.toFixed(3)),
    errors,
    warnings
  };
}

function findForeignScriptRuns(body = "") {
  const pattern = /[\p{Script=Arabic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Cyrillic}\p{Script=Devanagari}\p{Script=Thai}]+/gu;
  return [...String(body).matchAll(pattern)].map((match) => ({
    index: Number(match.index || 0),
    text: match[0],
    context: String(body).slice(Math.max(0, Number(match.index || 0) - 24), Number(match.index || 0) + match[0].length + 24)
  }));
}

function findSemanticPredicateMismatches(sentences = []) {
  const inanimateSubject = /(?:집|건물|주택|오두막|궁전|성벽|벽|문|창문|지붕|바닥|방|마을|도시|도로|거리|탑|마차|차량|기계|검|칼|방패|갑옷|가구)(?:은|는|이|가|도|만)/gu;
  const livingInjuryPredicate = /(?:상처(?:를)?\s*입|부상(?:을)?\s*(?:입|당하)|다치|피(?:를)?\s*흘리)/u;
  const laterExplicitSubject = /[가-힣][가-힣0-9·\s]{0,12}(?:은|는|이|가)\s/u;
  const mismatches = [];
  sentences.forEach((sentence, sentenceIndex) => {
    const clauses = sentence.split(/[,;]|(?:는데|지만|으나|더니)\s*/u).map((item) => item.trim()).filter(Boolean);
    for (const clause of clauses) {
      for (const match of clause.matchAll(inanimateSubject)) {
        const tail = clause.slice((match.index || 0) + match[0].length, (match.index || 0) + match[0].length + 56);
        const predicateIndex = tail.search(livingInjuryPredicate);
        if (predicateIndex < 0) continue;
        const between = tail.slice(0, predicateIndex);
        if (laterExplicitSubject.test(between)) continue;
        mismatches.push({ index: sentenceIndex + 1, subject: match[0], sentence });
        break;
      }
      if (mismatches.at(-1)?.index === sentenceIndex + 1) break;
    }
  });
  return mismatches;
}

export function storyHeavenSerialQualityThresholds(episodeNo = null) {
  return Number(episodeNo) === 1
    ? Object.freeze({ ...STORYHEAVEN_SERIAL_LIMITS.quality, ...STORYHEAVEN_FIRST_EPISODE_QUALITY })
    : STORYHEAVEN_SERIAL_LIMITS.quality;
}

export function decideStoryHeavenSerialReview({ review, qa, rewriteCount = 0, episodeNo = null }) {
  const scores = review?.scores || {};
  const thresholds = storyHeavenSerialQualityThresholds(episodeNo);
  const readerExperienceScore = calculateStoryHeavenReaderExperienceScore(scores);
  const failedMetrics = Object.entries(thresholds)
    .filter(([name, threshold]) => !Number.isFinite(Number(scores[name])) || scores[name] == null || Number(scores[name]) < threshold)
    .map(([name, threshold]) => ({ name, score: Number.isFinite(Number(scores[name])) ? Number(scores[name] || 0) : 0, threshold }));
  if (review?.styleAssessment) {
    for (const [name, threshold] of Object.entries(STORYHEAVEN_PROSE_STYLE_QUALITY)) {
      const score = Number(review.styleAssessment.scores?.[name] || 0);
      if (score < threshold) failedMetrics.push({ name: `style.${name}`, score, threshold });
    }
  }
  const nextReadFailure = review?.comparativeVerdict
    && review.comparativeVerdict.wouldReadNext !== true;
  const criticalIssueFailure = Array.isArray(review?.issues)
    && review.issues.some((editorialIssue) => editorialIssue?.severity === "critical");
  const advisoryIssueFailure = Array.isArray(review?.issues)
    && review.issues.some((editorialIssue) => editorialIssue?.severity === "warning");
  const severeMetricFailure = failedMetrics.some(({ score, threshold }) => score < threshold - 8);
  const unresolvedRepair = Array.isArray(review?.repairVerification)
    && review.repairVerification.some((item) => item?.status !== "resolved");
  const mandatoryFailure = !qa?.passed || Number(qa?.score || 0) < thresholds.koreanReadability
    || review?.toneAssessment?.fitsDirection === false
    || review?.safetyPassed !== true
    || nextReadFailure
    || criticalIssueFailure
    || unresolvedRepair
    || severeMetricFailure
    || review?.decision === "blocked";
  const strictApproval = !mandatoryFailure
    && review?.decision === "approved"
    && !advisoryIssueFailure
    && failedMetrics.length === 0;
  if (strictApproval) {
    return {
      state: "approved",
      failedMetrics,
      rewriteAllowed: false,
      readerExperienceScore,
      approvalReason: "strict_quality_pass"
    };
  }
  const boundedAdvisoryApproval = !mandatoryFailure
    && rewriteCount >= STORYHEAVEN_SERIAL_LIMITS.rewriteMax
    && new Set(["approved", "rewrite_required"]).has(review?.decision);
  if (boundedAdvisoryApproval) {
    return {
      state: "approved",
      failedMetrics,
      rewriteAllowed: false,
      readerExperienceScore,
      advisoryApproval: true,
      approvalReason: "bounded_rewrite_advisory_only"
    };
  }
  const rewriteAllowed = rewriteCount < STORYHEAVEN_SERIAL_LIMITS.rewriteMax && review?.decision !== "blocked";
  return {
    state: rewriteAllowed ? "rewrite_required" : "blocked",
    failedMetrics,
    rewriteAllowed,
    readerExperienceScore,
    approvalReason: mandatoryFailure ? "mandatory_gate_not_met" : "advisory_rewrite_pending"
  };
}

export function calculateStoryHeavenReaderExperienceScore(scores = {}) {
  const weights = {
    readerOrientation: 0.10,
    openingGrip: 0.08,
    sceneVisualization: 0.08,
    narrativeMomentum: 0.10,
    emotionalPayoff: 0.08,
    genrePromise: 0.08,
    curiosityAndHook: 0.08,
    characterAgency: 0.05,
    characterAttachment: 0.12,
    relationshipMomentum: 0.08,
    readerReward: 0.08,
    premiseAccessibility: 0.05,
    novelty: 0.02
  };
  const score = Object.entries(weights).reduce((sum, [name, weight]) => {
    return sum + Math.max(0, Math.min(100, Number(scores[name]) || 0)) * weight;
  }, 0);
  return Number(score.toFixed(1));
}

function normalizeConcept(source, options = {}) {
  const legacyConceptCopy = options.allowLegacyConceptCopy === true;
  const genrePreset = expectedGenrePreset(options);
  const direction = narrativeDirectionFromPayload(options.payload);
  const concept = {
    ...(direction ? { narrativeDirection: direction } : {}),
    title: requiredText(source.title, 80, 2, "serial_concept_title_invalid"),
    logline: requiredText(source.logline, 220, 20, "serial_concept_logline_invalid"),
    synopsis: legacyConceptCopy
      ? requiredText(source.synopsis, 2_000, 100, "serial_concept_synopsis_invalid")
      : normalizePublicSynopsis(source.synopsis),
    internalPlanningSummary: requiredText(
      source.internalPlanningSummary || (legacyConceptCopy ? source.synopsis : ""),
      4_000,
      100,
      "serial_internal_planning_summary_invalid"
    ),
    genres: requiredList(source.genres, { min: 1, max: 5, itemMax: 40 }, "serial_concept_genres_invalid"),
    tags: stringList(source.tags, { max: 5, itemMax: 30 }),
    rating: ["all", "teen"].includes(source.rating) ? source.rating : "teen",
    readerPromise: requiredText(source.readerPromise, 300, 20, "serial_reader_promise_invalid"),
    familiarPleasure: requiredText(source.familiarPleasure, 300, 10, "serial_familiar_pleasure_invalid"),
    novelTwist: requiredText(source.novelTwist, 300, 10, "serial_novel_twist_invalid"),
    targetAge: ["all", "teen"].includes(source.targetAge) ? source.targetAge : "teen"
  };
  if (genrePreset) {
    concept.genrePreset = genrePreset;
    concept.genreExperiencePlan = normalizeGenreExperiencePlan(source.genreExperiencePlan, genrePreset);
  }
  if (!legacyConceptCopy || Object.keys(object(source.premiseAudit)).length > 0) {
    concept.premiseAudit = normalizePremiseAudit(source.premiseAudit);
  }
  if (!legacyConceptCopy || Object.keys(object(source.readerAppealPlan)).length > 0) {
    concept.readerAppealPlan = normalizeReaderAppealPlan(source.readerAppealPlan, options);
  }
  if (!legacyConceptCopy || Object.keys(object(source.developmentRoom)).length > 0) {
    concept.developmentRoom = normalizeDevelopmentRoom(source.developmentRoom, concept.title);
  }
  if (!legacyConceptCopy || Object.keys(object(source.storyCore)).length > 0) {
    concept.storyCore = normalizeStoryCore(source.storyCore);
  }
  return concept;
}

function normalizeVoiceSample(value) {
  const source = object(value);
  const sampleBody = requiredText(source.sampleBody, 1_400, 500, "serial_voice_sample_body_invalid");
  const readableCharacters = [...sampleBody.replace(/\s+/gu, "")].length;
  if (readableCharacters < 500 || readableCharacters > 1_000) {
    throw new Error("serial_voice_sample_length_invalid");
  }
  return {
    sampleTitle: requiredText(source.sampleTitle, 80, 2, "serial_voice_sample_title_invalid"),
    sampleBody,
    readableCharacters,
    sceneIntent: requiredText(source.sceneIntent, 500, 20, "serial_voice_sample_intent_invalid"),
    styleChoices: requiredList(source.styleChoices, { min: 3, max: 6, itemMax: 240 }, "serial_voice_sample_choices_invalid")
  };
}

function normalizeVoiceReview(value, options = {}) {
  const source = object(value);
  const proseStyle = expectedProseStyle(options);
  if (!proseStyle) throw new Error("serial_voice_review_style_missing");
  const scoresSource = object(source.scores);
  const evidenceSource = object(source.evidence);
  const scores = {};
  const evidence = {};
  for (const key of Object.keys(STORYHEAVEN_PROSE_STYLE_QUALITY)) {
    const score = integer(scoresSource[key], 0, 100, null);
    if (score === null) throw new Error(`serial_voice_review_${key}_invalid`);
    scores[key] = score;
    evidence[key] = requiredList(evidenceSource[key], { min: 1, max: 3, itemMax: 300 }, `serial_voice_review_${key}_evidence_invalid`);
  }
  const thresholdPassed = Object.entries(STORYHEAVEN_PROSE_STYLE_QUALITY)
    .every(([name, threshold]) => Number(scores[name]) >= threshold);
  const corrections = stringList(source.corrections, { max: 6, itemMax: 300 });
  if (!thresholdPassed) {
    const fallbackCorrections = Object.entries(STORYHEAVEN_PROSE_STYLE_QUALITY)
      .filter(([name, threshold]) => Number(scores[name]) < threshold)
      .map(([name]) => ({
        voiceAdherence: "확정 문체의 서술 거리·어휘·유머 원천과 어긋난 문장을 프로필 범위 안에서 고친다.",
        dialogueCharacterization: "두 인물의 대화 목적과 정보 제시 순서를 분리해 이름을 가려도 구분되게 한다.",
        toneConsistency: "장면의 감정 전환은 유지하되 이유 없는 어조 변화와 손실을 지우는 반응을 고친다.",
        sentenceRhythm: "같은 길이와 종결이 반복되는 문장을 행동·반응·결과의 서로 다른 호흡으로 조정한다."
      })[name]);
    for (const correction of fallbackCorrections) {
      if (correction && !corrections.includes(correction)) corrections.push(correction);
    }
    if (corrections.length < 2) corrections.push("샘플의 약한 문장만 고치고 기획·사건·인물 설정은 바꾸지 않는다.");
  }
  return {
    profileId: proseStyle.resolvedId,
    profileLabel: proseStyle.label,
    approved: thresholdPassed,
    scores,
    evidence,
    summary: requiredText(source.summary, 600, 20, "serial_voice_review_summary_invalid"),
    corrections
  };
}

function normalizePremiseAudit(value) {
  const source = object(value);
  const entryTypes = new Set(["native", "summoned", "transported", "reincarnated", "possessed", "regressed", "other"]);
  const entryTypeValue = String(source.entryType || "").trim().toLowerCase();
  const entryType = entryTypes.has(entryTypeValue) ? entryTypeValue : null;
  if (!entryType) throw new Error("serial_premise_entry_type_invalid");

  const priorLifeSkillRelationValue = String(source.priorLifeSkillRelation || "").trim().toLowerCase();
  const priorLifeSkillRelation = ["none", "indirect"].includes(priorLifeSkillRelationValue)
    ? priorLifeSkillRelationValue
    : null;
  if (!priorLifeSkillRelation) throw new Error("serial_premise_prior_skill_relation_invalid");

  const usesMatchingTaskTransfer = requiredBoolean(
    source.usesMatchingTaskTransfer,
    "serial_premise_matching_task_transfer_invalid"
  );
  if (usesMatchingTaskTransfer) throw new Error("serial_premise_matching_task_transfer_forbidden");

  const immediateAcceptance = requiredBoolean(
    source.immediateAcceptance,
    "serial_premise_immediate_acceptance_invalid"
  );
  const nameKnownBeforeIntroduction = requiredBoolean(
    source.nameKnownBeforeIntroduction,
    "serial_premise_name_knowledge_invalid"
  );
  if (entryType !== "native" && immediateAcceptance) {
    throw new Error("serial_premise_immediate_acceptance_forbidden");
  }
  if (entryType !== "native" && nameKnownBeforeIntroduction) {
    throw new Error("serial_premise_name_leak_forbidden");
  }

  const abilitySource = object(source.abilityPlan);
  const abilityModeValue = String(abilitySource.mode || "").trim().toLowerCase();
  const abilityMode = ["none", "familiar", "single_twist"].includes(abilityModeValue)
    ? abilityModeValue
    : null;
  if (!abilityMode) throw new Error("serial_ability_mode_invalid");
  const extraRuleCount = integer(abilitySource.extraRuleCount, 0, 1, null);
  if (extraRuleCount === null) throw new Error("serial_ability_extra_rule_count_invalid");
  const hasMultiStepTrigger = requiredBoolean(
    abilitySource.hasMultiStepTrigger,
    "serial_ability_trigger_shape_invalid"
  );
  if (hasMultiStepTrigger) throw new Error("serial_ability_trigger_too_complex");
  const targetType = requiredEnum(
    String(abilitySource.targetType || "").trim().toLowerCase(),
    ["none", "self", "person", "object", "place", "contract_party", "promise_party", "other"],
    "serial_ability_target_type_invalid"
  );
  const requiresTargetEvidence = abilityMode !== "none" && targetType !== "none";

  return {
    entryType,
    usesMatchingTaskTransfer,
    priorLifeSkillRelation,
    transitionCause: requiredText(source.transitionCause, 400, 20, "serial_premise_transition_cause_invalid"),
    localReception: requiredText(source.localReception, 500, 30, "serial_premise_local_reception_invalid"),
    immediateAcceptance,
    nameKnowledgeRule: requiredText(source.nameKnowledgeRule, 400, 20, "serial_premise_name_rule_invalid"),
    nameKnownBeforeIntroduction,
    languageRule: requiredText(source.languageRule, 400, 20, "serial_premise_language_rule_invalid"),
    firstAcceptanceCondition: requiredText(source.firstAcceptanceCondition, 400, 20, "serial_premise_acceptance_condition_invalid"),
    familiarGenreFoundation: requiredText(source.familiarGenreFoundation, 300, 20, "serial_premise_familiar_foundation_invalid"),
    differentiator: requiredText(source.differentiator, 240, 10, "serial_premise_differentiator_invalid"),
    abilityPlan: {
      mode: abilityMode,
      coreAbility: requiredText(abilitySource.coreAbility, 180, 5, "serial_ability_core_invalid"),
      activation: requiredText(abilitySource.activation, 140, 5, "serial_ability_activation_invalid"),
      costOrLimit: requiredText(abilitySource.costOrLimit, 180, 5, "serial_ability_limit_invalid"),
      extraRuleCount,
      hasMultiStepTrigger,
      readerExplanation: requiredText(abilitySource.readerExplanation, 180, 10, "serial_ability_explanation_invalid"),
      targetType,
      eligibilityRule: requiresTargetEvidence
        ? requiredText(abilitySource.eligibilityRule, 400, 20, "serial_ability_eligibility_rule_invalid")
        : text(abilitySource.eligibilityRule, 400),
      requiredEvidence: requiresTargetEvidence
        ? requiredText(abilitySource.requiredEvidence, 400, 20, "serial_ability_required_evidence_invalid")
        : text(abilitySource.requiredEvidence, 400),
      forbiddenInference: requiresTargetEvidence
        ? requiredText(abilitySource.forbiddenInference, 400, 20, "serial_ability_forbidden_inference_invalid")
        : text(abilitySource.forbiddenInference, 400)
    }
  };
}

function normalizeReaderAppealPlan(value, options = {}) {
  const source = object(value);
  const dominantPleasures = new Set([
    "growth", "problem_solving", "relationship", "mystery", "survival",
    "wonder", "humor", "healing", "revenge", "adventure", "other"
  ]);
  const dominantPleasureValue = String(source.dominantPleasure || "").trim().toLowerCase();
  const dominantPleasure = dominantPleasures.has(dominantPleasureValue)
    ? dominantPleasureValue
    : null;
  if (!dominantPleasure) throw new Error("serial_reader_appeal_dominant_pleasure_invalid");

  const earlyEpisodePlan = array(source.earlyEpisodePlan).slice(0, 3).map((item) => {
    const entry = object(item);
    return {
      installment: ["prologue", "main-1", "main-2"].includes(entry.installment) ? entry.installment : "",
      concreteGoal: requiredText(entry.concreteGoal, 240, 10, "serial_reader_appeal_early_goal_invalid"),
      genreReward: requiredText(entry.genreReward, 240, 10, "serial_reader_appeal_early_reward_invalid"),
      relationshipChange: requiredText(entry.relationshipChange, 300, 10, "serial_reader_appeal_early_relationship_invalid"),
      personalConsequence: requiredText(entry.personalConsequence, 300, 10, "serial_reader_appeal_early_consequence_invalid")
    };
  });
  const expectedInstallments = ["prologue", "main-1", "main-2"];
  if (earlyEpisodePlan.length !== expectedInstallments.length
    || earlyEpisodePlan.some((item, index) => item.installment !== expectedInstallments[index])) {
    throw new Error("serial_reader_appeal_early_plan_invalid");
  }

  return {
    humanPremise: requiredText(source.humanPremise, 240, 20, "serial_reader_appeal_human_premise_invalid"),
    relatableLack: requiredText(source.relatableLack, 300, 20, "serial_reader_appeal_lack_invalid"),
    immediateWant: requiredText(source.immediateWant, 240, 20, "serial_reader_appeal_want_invalid"),
    personalStake: requiredText(source.personalStake, 300, 20, "serial_reader_appeal_stake_invalid"),
    flawedChoicePattern: requiredText(source.flawedChoicePattern, 300, 20, "serial_reader_appeal_choice_pattern_invalid"),
    firstRelationshipFriction: requiredText(source.firstRelationshipFriction, 400, 30, "serial_reader_appeal_relationship_invalid"),
    dominantPleasure,
    familiarGenreRewards: requiredList(source.familiarGenreRewards, { min: 2, max: 4, itemMax: 180 }, "serial_reader_appeal_genre_rewards_invalid"),
    prologueRewards: requiredList(source.prologueRewards, { min: 2, max: 3, itemMax: 220 }, "serial_reader_appeal_prologue_rewards_invalid"),
    earlyEpisodePlan,
    recentConceptComparison: normalizeRecentConceptComparison(source.recentConceptComparison, options)
  };
}

function normalizeDevelopmentRoom(value, finalTitle) {
  const source = object(value);
  const candidates = normalizeConceptCandidates(source);

  const reportSource = object(source.selectionReport);
  const candidateIds = new Set(candidates.map((item) => item.candidateId));
  const selectedCandidateId = requiredText(reportSource.selectedCandidateId, 50, 3, "serial_candidate_selection_invalid");
  if (!candidateIds.has(selectedCandidateId)) throw new Error("serial_candidate_selection_invalid");
  const rankingInputs = array(reportSource.ranking);
  if (rankingInputs.length !== 4) throw new Error("serial_candidate_ranking_invalid");
  const ranking = rankingInputs.map((item) => {
    const rank = object(item);
    const candidateId = requiredText(rank.candidateId, 50, 3, "serial_candidate_ranking_invalid");
    return {
      candidateId,
      characterMagnetism: requiredScore(rank.characterMagnetism, "serial_candidate_character_score_invalid"),
      emotionalEngine: requiredScore(rank.emotionalEngine, "serial_candidate_emotion_score_invalid"),
      scenePotential: requiredScore(rank.scenePotential, "serial_candidate_scene_score_invalid"),
      expansionCapacity: requiredScore(rank.expansionCapacity, "serial_candidate_expansion_score_invalid"),
      genreDelight: requiredScore(rank.genreDelight, "serial_candidate_genre_score_invalid"),
      clarity: requiredScore(rank.clarity, "serial_candidate_clarity_score_invalid"),
      originalityDepth: requiredScore(rank.originalityDepth, "serial_candidate_originality_score_invalid"),
      verdict: requiredEnum(rank.verdict, ["selected", "rejected"], "serial_candidate_verdict_invalid"),
      weakness: requiredText(rank.weakness, 400, 10, "serial_candidate_weakness_invalid")
    };
  });
  if (ranking.length !== 4
    || new Set(ranking.map((item) => item.candidateId)).size !== 4
    || ranking.some((item) => !candidateIds.has(item.candidateId))
    || ranking.filter((item) => item.verdict === "selected").length !== 1
    || ranking.find((item) => item.verdict === "selected")?.candidateId !== selectedCandidateId) {
    throw new Error("serial_candidate_ranking_invalid");
  }
  const averageScore = (rank) => (
    rank.characterMagnetism + rank.emotionalEngine + rank.scenePotential + rank.expansionCapacity
    + rank.genreDelight + rank.clarity + rank.originalityDepth
  ) / 7;
  const selectedRank = ranking.find((item) => item.candidateId === selectedCandidateId);
  if (ranking.some((item) => averageScore(item) > averageScore(selectedRank))) {
    throw new Error("serial_candidate_selection_score_mismatch");
  }
  const selectedCandidate = candidates.find((item) => item.candidateId === selectedCandidateId);
  if (selectedCandidate.workingTitle !== finalTitle) throw new Error("serial_candidate_title_mismatch");

  const rejectionInputs = array(reportSource.rejectedReasons);
  if (rejectionInputs.length !== 3) throw new Error("serial_candidate_rejection_invalid");
  const rejectedReasons = rejectionInputs.map((item) => {
    const rejected = object(item);
    return {
      candidateId: requiredText(rejected.candidateId, 50, 3, "serial_candidate_rejection_invalid"),
      reason: requiredText(rejected.reason, 500, 20, "serial_candidate_rejection_invalid")
    };
  });
  const rejectedIds = candidates.filter((item) => item.candidateId !== selectedCandidateId).map((item) => item.candidateId);
  if (rejectedReasons.length !== 3
    || new Set(rejectedReasons.map((item) => item.candidateId)).size !== 3
    || rejectedIds.some((candidateId) => !rejectedReasons.some((item) => item.candidateId === candidateId))) {
    throw new Error("serial_candidate_rejection_invalid");
  }

  return {
    candidates,
    selectionReport: {
      selectedCandidateId,
      ranking,
      whySelected: requiredText(reportSource.whySelected, 700, 40, "serial_candidate_selection_reason_invalid"),
      proofScene: requiredText(reportSource.proofScene, 700, 40, "serial_candidate_proof_scene_invalid"),
      fatalRisk: requiredText(reportSource.fatalRisk, 500, 20, "serial_candidate_selected_risk_invalid"),
      mitigation: requiredText(reportSource.mitigation, 700, 30, "serial_candidate_mitigation_invalid"),
      rejectedReasons
    }
  };
}

function normalizeConceptCandidates(value) {
  const source = object(value);
  const candidateInputs = array(source.candidates);
  if (candidateInputs.length !== 4) throw new Error("serial_concept_candidates_invalid");
  const candidates = candidateInputs.map((item) => {
    const candidate = object(item);
    return {
      candidateId: requiredText(candidate.candidateId, 50, 3, "serial_candidate_id_invalid"),
      workingTitle: requiredText(candidate.workingTitle, 80, 2, "serial_candidate_title_invalid"),
      coreFantasy: requiredText(candidate.coreFantasy, 300, 20, "serial_candidate_fantasy_invalid"),
      humanDesire: requiredText(candidate.humanDesire, 300, 20, "serial_candidate_desire_invalid"),
      protagonistContradiction: requiredText(candidate.protagonistContradiction, 400, 20, "serial_candidate_contradiction_invalid"),
      centralRelationship: requiredText(candidate.centralRelationship, 400, 30, "serial_candidate_relationship_invalid"),
      worldPressure: requiredText(candidate.worldPressure, 400, 20, "serial_candidate_world_pressure_invalid"),
      storyEngine: requiredText(candidate.storyEngine, 500, 30, "serial_candidate_story_engine_invalid"),
      signatureScene: requiredText(candidate.signatureScene, 600, 40, "serial_candidate_signature_scene_invalid"),
      longTailQuestion: requiredText(candidate.longTailQuestion, 400, 20, "serial_candidate_long_tail_invalid"),
      familiarFoundation: requiredText(candidate.familiarFoundation, 300, 20, "serial_candidate_foundation_invalid"),
      controlledDifference: requiredText(candidate.controlledDifference, 300, 10, "serial_candidate_difference_invalid"),
      fatalRisk: requiredText(candidate.fatalRisk, 400, 20, "serial_candidate_risk_invalid"),
      fingerprint: normalizeStoryFingerprint(candidate.fingerprint)
    };
  });
  if (candidates.length !== 4 || new Set(candidates.map((item) => item.candidateId)).size !== 4) {
    throw new Error("serial_concept_candidates_invalid");
  }
  const fingerprintAxes = ["protagonistFrame", "openingMode", "episodeEngine", "storyArena", "powerSource", "oppositionType"];
  for (let left = 0; left < candidates.length; left += 1) {
    for (let right = left + 1; right < candidates.length; right += 1) {
      const matchingAxes = fingerprintAxes.filter((axis) => (
        candidates[left].fingerprint[axis] !== "other"
        && candidates[left].fingerprint[axis] === candidates[right].fingerprint[axis]
      ));
      if (matchingAxes.length >= 5) throw new Error("serial_concept_candidates_too_similar");
    }
  }

  return candidates;
}

function normalizeStoryCore(value) {
  const source = object(value);
  return {
    readerFantasy: requiredText(source.readerFantasy, 300, 20, "serial_story_core_fantasy_invalid"),
    emotionalCore: requiredText(source.emotionalCore, 300, 20, "serial_story_core_emotion_invalid"),
    protagonistContradiction: requiredText(source.protagonistContradiction, 400, 20, "serial_story_core_contradiction_invalid"),
    centralRelationship: requiredText(source.centralRelationship, 400, 30, "serial_story_core_relationship_invalid"),
    worldPressure: requiredText(source.worldPressure, 400, 20, "serial_story_core_world_pressure_invalid"),
    repeatableStoryEngine: requiredText(source.repeatableStoryEngine, 500, 30, "serial_story_core_engine_invalid"),
    signaturePromise: requiredText(source.signaturePromise, 400, 20, "serial_story_core_promise_invalid"),
    thematicQuestion: requiredText(source.thematicQuestion, 400, 20, "serial_story_core_theme_invalid"),
    proofOfConceptScene: requiredText(source.proofOfConceptScene, 700, 40, "serial_story_core_proof_invalid"),
    longTailSources: requiredList(source.longTailSources, { min: 3, max: 7, itemMax: 400 }, "serial_story_core_long_tail_invalid")
  };
}

function normalizeRecentConceptComparison(value, options = {}) {
  const source = object(value);
  const recentConcepts = array(object(options.payload).recentConcepts);
  const recentTitles = [...new Set(recentConcepts.map((item) => text(object(item).title, 80)).filter(Boolean))];
  const titleSet = new Set(recentTitles);
  const minimumCompared = Math.min(5, recentTitles.length);
  const comparedTitles = requiredList(
    source.comparedTitles,
    { min: minimumCompared, max: 10, itemMax: 80 },
    "serial_recent_concept_comparison_invalid"
  );
  if (comparedTitles.some((title) => !titleSet.has(title))) {
    throw new Error("serial_recent_concept_comparison_invalid");
  }
  const nearestTitle = requiredText(source.nearestTitle, 80, 2, "serial_recent_concept_nearest_invalid");
  if (recentTitles.length && (nearestTitle === "none" || !titleSet.has(nearestTitle) || !comparedTitles.includes(nearestTitle))) {
    throw new Error("serial_recent_concept_nearest_invalid");
  }
  if (!recentTitles.length && nearestTitle !== "none") {
    throw new Error("serial_recent_concept_nearest_invalid");
  }
  const overlapAxisCount = integer(source.overlapAxisCount, 0, 2, null);
  if (overlapAxisCount === null) throw new Error("serial_recent_comparison_overlap_invalid");
  const usesRecentTemplate = requiredBoolean(source.usesRecentTemplate, "serial_recent_template_flag_invalid");
  if (usesRecentTemplate) throw new Error("serial_recent_template_forbidden");

  const fingerprint = normalizeStoryFingerprint(source.fingerprint);
  const axes = ["protagonistFrame", "openingMode", "episodeEngine", "storyArena", "powerSource", "oppositionType"];
  for (const recent of recentConcepts) {
    const recentFingerprint = object(object(recent).fingerprint);
    const matchingAxes = axes.filter((axis) => (
      fingerprint[axis] !== "other"
      && recentFingerprint[axis]
      && recentFingerprint[axis] !== "other"
      && fingerprint[axis] === recentFingerprint[axis]
    ));
    if (matchingAxes.length >= 5) throw new Error("serial_recent_structure_too_similar");
  }

  return {
    comparedTitles,
    nearestTitle,
    overlapAxisCount,
    usesRecentTemplate,
    repeatedPatternsToAvoid: requiredList(source.repeatedPatternsToAvoid, { min: 2, max: 6, itemMax: 240 }, "serial_recent_patterns_invalid"),
    structuralDifferences: requiredList(source.structuralDifferences, { min: recentTitles.length ? 3 : 1, max: 6, itemMax: 240 }, "serial_recent_differences_invalid"),
    fingerprint
  };
}

function normalizeStoryFingerprint(value) {
  const source = object(value);
  return {
    protagonistFrame: requiredEnum(source.protagonistFrame, ["student", "worker", "caregiver", "outcast", "authority", "ensemble", "nonhuman", "other"], "serial_story_fingerprint_protagonist_invalid"),
    openingMode: requiredEnum(source.openingMode, ["quiet_anomaly", "social_conflict", "deadline", "investigation", "chase", "accident", "combat", "arrival", "aftermath", "other"], "serial_story_fingerprint_opening_invalid"),
    episodeEngine: requiredEnum(source.episodeEngine, ["growth_combat", "quest_adventure", "case_solving", "survival", "relationship", "craft_work", "political", "mystery_investigation", "healing_community", "comedy_escalation", "other"], "serial_story_fingerprint_engine_invalid"),
    storyArena: requiredEnum(source.storyArena, ["school", "workplace", "household", "journey", "court", "frontier", "city", "village", "institution", "wilderness", "multiple", "other"], "serial_story_fingerprint_arena_invalid"),
    powerSource: requiredEnum(source.powerSource, ["none", "body_skill", "magic", "system", "artifact", "knowledge", "social_bond", "craft", "transformation", "other"], "serial_story_fingerprint_power_invalid"),
    oppositionType: requiredEnum(source.oppositionType, ["rival", "monster", "institution", "environment", "inner_conflict", "relationship", "mystery", "mixed", "other"], "serial_story_fingerprint_opposition_invalid")
  };
}

function normalizePublicSynopsis(value) {
  const synopsis = requiredText(value, 2_000, 100, "serial_concept_synopsis_invalid");
  if ([...synopsis].length > 700) throw new Error("serial_concept_synopsis_invalid");
  const sentenceCount = synopsis.match(/[.!?]+/gu)?.length || 1;
  if (sentenceCount < 2 || sentenceCount > 6) throw new Error("serial_public_synopsis_sentence_count_invalid");
  if (STORYHEAVEN_PUBLIC_SYNOPSIS_META_PATTERNS.some((pattern) => pattern.test(synopsis))) {
    throw new Error("serial_public_synopsis_meta_exposed");
  }
  return synopsis;
}

function normalizeBible(source, options = {}) {
  const developmentV2 = Object.keys(object(object(options.payload).concept?.storyCore)).length > 0;
  const characters = array(source.characters).slice(0, 12).map((item, index) => {
    const value = object(item);
    const character = {
      id: text(value.id, 50) || `character-${index + 1}`,
      name: requiredText(value.name, 80, 1, "serial_character_name_invalid"),
      role: requiredText(value.role, 120, 2, "serial_character_role_invalid"),
      desire: requiredText(value.desire, 300, 5, "serial_character_desire_invalid"),
      fear: requiredText(value.fear, 300, 5, "serial_character_fear_invalid"),
      secret: text(value.secret, 500),
      knowledge: stringList(value.knowledge, { max: 20, itemMax: 300 })
    };
    if (developmentV2) {
      Object.assign(character, {
        misbelief: requiredText(value.misbelief, 400, 10, "serial_character_misbelief_invalid"),
        contradiction: requiredText(value.contradiction, 400, 10, "serial_character_contradiction_invalid"),
        dignity: requiredText(value.dignity, 300, 10, "serial_character_dignity_invalid"),
        shame: requiredText(value.shame, 300, 10, "serial_character_shame_invalid"),
        competence: requiredText(value.competence, 300, 10, "serial_character_competence_invalid"),
        behavioralTell: requiredText(value.behavioralTell, 300, 10, "serial_character_behavior_invalid"),
        decisionRule: requiredText(value.decisionRule, 400, 10, "serial_character_decision_rule_invalid"),
        speechPattern: requiredText(value.speechPattern, 400, 10, "serial_character_speech_pattern_invalid"),
        changeResistance: requiredText(value.changeResistance, 400, 10, "serial_character_change_resistance_invalid")
      });
    }
    return character;
  });
  if (characters.length < 2 || new Set(characters.map((character) => character.id)).size !== characters.length) {
    throw new Error("serial_bible_characters_invalid");
  }
  const relationshipWeb = developmentV2 ? normalizeRelationshipWeb(source.relationshipWeb, characters) : null;
  const worldDynamics = developmentV2 ? normalizeWorldDynamics(source.worldDynamics) : null;
  const worldRules = requiredList(source.worldRules, { min: 5, max: 24, itemMax: 500 }, "serial_world_rules_invalid");
  const forbiddenContradictions = requiredList(source.forbiddenContradictions, { min: 3, max: 20, itemMax: 500 }, "serial_forbidden_rules_invalid");
  const voice = object(source.voiceProfile);
  const direction = narrativeDirectionFromPayload(options.payload);
  const proseStyle = expectedProseStyle(options);
  const voiceCalibration = normalizeVoiceCalibration(object(options.payload).voiceCalibration, proseStyle);
  const dialogueRange = array(proseStyle?.lockedStyle?.dialogueRange);
  const dialogueRatio = integer(voice.dialogueRatio, 0, 100, 35);
  if (proseStyle && (dialogueRatio < Number(dialogueRange[0]) || dialogueRatio > Number(dialogueRange[1]))) {
    throw new Error("serial_voice_dialogue_style_range_invalid");
  }
  const narrative = object(source.narrativeBlueprint);
  const expectedPlan = expectedSeriesPlan(options);
  const seriesArchitecture = normalizeSeriesArchitecture(
    narrative.seriesArchitecture,
    expectedPlan,
    characters
  );
  return {
    worldRules,
    characters,
    ...(developmentV2 ? { relationshipWeb, worldDynamics } : {}),
    timeline: requiredList(source.timeline, { min: 3, max: 40, itemMax: 500 }, "serial_timeline_invalid"),
    glossary: stringList(source.glossary, { max: 40, itemMax: 300 }),
    forbiddenContradictions,
    voiceProfile: {
      ...(direction ? { narrativeDirection: direction } : {}),
      ...(proseStyle ? {
        proseStyle,
        styleContractId: `${proseStyle.version}:${proseStyle.resolvedId}`,
        ...(voiceCalibration ? { calibration: voiceCalibration } : {})
      } : {}),
      narratorDistance: requiredText(voice.narratorDistance, 120, 2, "serial_voice_distance_invalid"),
      sentenceRhythm: requiredText(voice.sentenceRhythm, 200, 2, "serial_voice_rhythm_invalid"),
      dialogueRatio,
      humorStyle: direction?.humorMode === "none" ? STORYHEAVEN_HUMOR_PROFILES.none.guidance : text(voice.humorStyle, 200),
      descriptionDensity: integer(voice.descriptionDensity, 0, 100, 50),
      emotionStyle: requiredText(voice.emotionStyle, 200, 2, "serial_voice_emotion_invalid"),
      sensoryPalette: requiredText(voice.sensoryPalette, 240, 10, "serial_voice_sensory_palette_invalid"),
      visualizationRules: requiredList(voice.visualizationRules, { min: 3, max: 8, itemMax: 240 }, "serial_voice_visualization_rules_invalid"),
      readerOnboardingRules: requiredList(voice.readerOnboardingRules, { min: 4, max: 8, itemMax: 300 }, "serial_voice_reader_onboarding_rules_invalid"),
      forbiddenHabits: stringList(voice.forbiddenHabits, { max: 20, itemMax: 160 })
    },
    narrativeBlueprint: {
      informationStrategy: requiredText(narrative.informationStrategy, 500, 20, "serial_narrative_information_invalid"),
      openingModes: requiredList(narrative.openingModes, { min: 3, max: 7, itemMax: 120 }, "serial_narrative_openings_invalid"),
      signatureTechniques: requiredList(narrative.signatureTechniques, { min: 3, max: 7, itemMax: 160 }, "serial_narrative_techniques_invalid"),
      escalationPattern: requiredText(narrative.escalationPattern, 500, 20, "serial_narrative_escalation_invalid"),
      revealCadence: requiredText(narrative.revealCadence, 500, 20, "serial_narrative_reveal_invalid"),
      noveltyPolicy: requiredText(narrative.noveltyPolicy, 500, 20, "serial_narrative_novelty_invalid"),
      antiRepetitionRules: requiredList(narrative.antiRepetitionRules, { min: 3, max: 10, itemMax: 240 }, "serial_narrative_repetition_invalid"),
      ...(developmentV2 ? { planningHorizon: normalizePlanningHorizon(narrative.planningHorizon, expectedPlan) } : {}),
      seriesArchitecture
    }
  };
}

function normalizeVoiceCalibration(value, proseStyle) {
  const source = object(value);
  if (!proseStyle || !source.status) return null;
  const scores = {};
  for (const key of Object.keys(STORYHEAVEN_PROSE_STYLE_QUALITY)) {
    scores[key] = integer(object(source.scores)[key], 0, 100, 0);
  }
  return {
    status: ["approved", "caution"].includes(source.status) ? source.status : "caution",
    attemptCount: integer(source.attemptCount, 1, 2, 1),
    profileId: proseStyle.resolvedId,
    scores,
    summary: text(source.summary, 600),
    corrections: stringList(source.corrections, { max: 6, itemMax: 300 }),
    sourceReviewJobId: text(source.sourceReviewJobId, 36)
  };
}

function normalizeGenreExperiencePlan(value, preset) {
  const source = object(value);
  return {
    presetId: preset.resolvedId,
    corePromise: requiredText(source.corePromise, 500, 20, "serial_genre_experience_promise_invalid"),
    progressionLoop: requiredText(source.progressionLoop, 600, 30, "serial_genre_experience_progression_invalid"),
    firstVolumeArc: requiredText(source.firstVolumeArc, 800, 40, "serial_genre_experience_first_volume_invalid"),
    recurringRewards: requiredList(source.recurringRewards, { min: 4, max: 6, itemMax: 240 }, "serial_genre_experience_rewards_invalid"),
    arcVariations: requiredList(source.arcVariations, { min: 4, max: 8, itemMax: 240 }, "serial_genre_experience_variations_invalid"),
    powerOrSkillLimit: requiredText(source.powerOrSkillLimit, 500, 20, "serial_genre_experience_limit_invalid"),
    quietEpisodePleasure: requiredText(source.quietEpisodePleasure, 500, 20, "serial_genre_experience_quiet_invalid"),
    clicheRisks: requiredList(source.clicheRisks, { min: 2, max: 5, itemMax: 240 }, "serial_genre_experience_cliche_invalid")
  };
}

function expectedGenrePreset(options = {}) {
  const payload = object(options.payload);
  const source = object(
    payload.genrePreset
    || payload.schedule?.policy?.genrePreset
    || payload.concept?.genrePreset
    || payload.bible?.concept?.genrePreset
  );
  return source.resolvedId && source.resolvedId !== "manual" && source.version ? source : null;
}

function expectedProseStyle(options = {}) {
  const payload = object(options.payload);
  const source = object(
    payload.proseStyle
    || payload.schedule?.policy?.proseStyle
    || payload.bible?.voiceProfile?.proseStyle
  );
  return source.resolvedId && source.version && object(source.lockedStyle).sentenceRhythm ? source : null;
}

function normalizeRelationshipWeb(value, characters) {
  const characterIds = new Set(characters.map((character) => character.id));
  const relationships = array(value).slice(0, 30).map((item) => {
    const relationship = object(item);
    const characterAId = requiredText(relationship.characterAId, 50, 1, "serial_relationship_character_invalid");
    const characterBId = requiredText(relationship.characterBId, 50, 1, "serial_relationship_character_invalid");
    if (characterAId === characterBId || !characterIds.has(characterAId) || !characterIds.has(characterBId)) {
      throw new Error("serial_relationship_character_invalid");
    }
    return {
      characterAId,
      characterBId,
      currentBond: requiredText(relationship.currentBond, 400, 10, "serial_relationship_bond_invalid"),
      mutualNeed: requiredText(relationship.mutualNeed, 400, 10, "serial_relationship_need_invalid"),
      valueConflict: requiredText(relationship.valueConflict, 400, 10, "serial_relationship_conflict_invalid"),
      hiddenDebt: requiredText(relationship.hiddenDebt, 400, 10, "serial_relationship_debt_invalid"),
      boundary: requiredText(relationship.boundary, 400, 10, "serial_relationship_boundary_invalid"),
      pressureTest: requiredText(relationship.pressureTest, 500, 20, "serial_relationship_pressure_invalid"),
      possibleShift: requiredText(relationship.possibleShift, 500, 10, "serial_relationship_shift_invalid")
    };
  });
  if (relationships.length < 1) throw new Error("serial_relationship_web_invalid");
  const pairKeys = relationships.map((item) => [item.characterAId, item.characterBId].sort().join("::"));
  if (new Set(pairKeys).size !== pairKeys.length) throw new Error("serial_relationship_pair_duplicate");
  return relationships;
}

function normalizeWorldDynamics(value) {
  const dynamics = array(value).slice(0, 16).map((item) => {
    const dynamic = object(item);
    return {
      key: requiredText(dynamic.key, 80, 3, "serial_world_dynamic_key_invalid"),
      force: requiredText(dynamic.force, 240, 2, "serial_world_dynamic_force_invalid"),
      want: requiredText(dynamic.want, 400, 10, "serial_world_dynamic_want_invalid"),
      resources: requiredList(dynamic.resources, { min: 1, max: 6, itemMax: 240 }, "serial_world_dynamic_resources_invalid"),
      methods: requiredList(dynamic.methods, { min: 1, max: 6, itemMax: 240 }, "serial_world_dynamic_methods_invalid"),
      pressure: requiredText(dynamic.pressure, 500, 20, "serial_world_dynamic_pressure_invalid"),
      secondOrderConsequences: requiredList(dynamic.secondOrderConsequences, { min: 2, max: 4, itemMax: 400 }, "serial_world_dynamic_consequences_invalid"),
      storySeeds: requiredList(dynamic.storySeeds, { min: 2, max: 5, itemMax: 400 }, "serial_world_dynamic_seeds_invalid")
    };
  });
  if (dynamics.length < 3 || new Set(dynamics.map((item) => item.key)).size !== dynamics.length) {
    throw new Error("serial_world_dynamics_invalid");
  }
  return dynamics;
}

function normalizePlanningHorizon(value, expectedPlan) {
  const source = object(value);
  const directionalThroughVolume = Math.min(3, expectedPlan.totalVolumes);
  if (integer(source.detailedThroughVolume, 1, expectedPlan.totalVolumes, null) !== 1
    || integer(source.directionalThroughVolume, 1, expectedPlan.totalVolumes, null) !== directionalThroughVolume
    || source.laterVolumesAreHypotheses !== true) {
    throw new Error("serial_planning_horizon_invalid");
  }
  return {
    detailedThroughVolume: 1,
    directionalThroughVolume,
    laterVolumesAreHypotheses: true,
    protectedElements: requiredList(source.protectedElements, { min: 4, max: 10, itemMax: 400 }, "serial_planning_protected_elements_invalid"),
    replanningTriggers: requiredList(source.replanningTriggers, { min: 3, max: 8, itemMax: 400 }, "serial_planning_triggers_invalid")
  };
}

function normalizeArcReplan(source, options = {}) {
  const payload = object(options.payload);
  const blueprint = object(payload.bible?.narrativeBlueprint);
  const horizon = object(blueprint.planningHorizon);
  const architecture = object(blueprint.seriesArchitecture);
  const arcScope = object(payload.arcScope);
  const protectedElements = array(horizon.protectedElements).map((item) => String(item || "").trim()).filter(Boolean);
  const replanningTriggers = array(horizon.replanningTriggers).map((item) => String(item || "").trim()).filter(Boolean);
  if (!protectedElements.length || !replanningTriggers.length || !arcScope.volumeNo) {
    throw new Error("serial_arc_replan_not_supported");
  }

  const protectedCommitmentChecks = array(source.protectedCommitmentChecks).map((item) => {
    const value = object(item);
    return {
      commitment: requiredText(value.commitment, 400, 1, "serial_arc_replan_commitment_invalid"),
      status: requiredEnum(value.status, ["preserve"], "serial_arc_replan_commitment_invalid"),
      evidence: requiredText(value.evidence, 600, 10, "serial_arc_replan_commitment_evidence_invalid")
    };
  });
  if (protectedCommitmentChecks.length !== protectedElements.length
    || new Set(protectedCommitmentChecks.map((item) => item.commitment)).size !== protectedElements.length
    || protectedElements.some((item) => !protectedCommitmentChecks.some((check) => check.commitment === item))) {
    throw new Error("serial_arc_replan_commitment_mismatch");
  }

  const triggerAssessment = array(source.triggerAssessment).map((item) => {
    const value = object(item);
    return {
      trigger: requiredText(value.trigger, 400, 1, "serial_arc_replan_trigger_invalid"),
      matched: requiredBoolean(value.matched, "serial_arc_replan_trigger_invalid"),
      evidence: requiredText(value.evidence, 600, 10, "serial_arc_replan_trigger_evidence_invalid")
    };
  });
  if (triggerAssessment.length !== replanningTriggers.length
    || new Set(triggerAssessment.map((item) => item.trigger)).size !== replanningTriggers.length
    || replanningTriggers.some((item) => !triggerAssessment.some((assessment) => assessment.trigger === item))) {
    throw new Error("serial_arc_replan_trigger_mismatch");
  }

  const strengthsToPreserve = array(source.strengthsToPreserve).slice(0, 6).map((item) => {
    const value = object(item);
    return {
      asset: requiredText(value.asset, 300, 10, "serial_arc_replan_strength_invalid"),
      evidence: requiredText(value.evidence, 600, 10, "serial_arc_replan_strength_evidence_invalid"),
      carryForward: requiredText(value.carryForward, 500, 10, "serial_arc_replan_strength_action_invalid")
    };
  });
  if (!strengthsToPreserve.length) throw new Error("serial_arc_replan_strengths_invalid");

  const weaknessesToRepair = array(source.weaknessesToRepair).slice(0, 6).map((item) => {
    const value = object(item);
    return {
      risk: requiredText(value.risk, 300, 10, "serial_arc_replan_weakness_invalid"),
      evidence: requiredText(value.evidence, 600, 10, "serial_arc_replan_weakness_evidence_invalid"),
      correction: requiredText(value.correction, 500, 10, "serial_arc_replan_correction_invalid")
    };
  });
  if (!weaknessesToRepair.length) throw new Error("serial_arc_replan_weaknesses_invalid");

  const directive = object(source.nextArcDirective);
  const nextArcDirective = {
    arcIntent: requiredText(directive.arcIntent, 600, 20, "serial_arc_replan_intent_invalid"),
    protagonistPressure: requiredText(directive.protagonistPressure, 500, 20, "serial_arc_replan_protagonist_invalid"),
    relationshipPressure: requiredText(directive.relationshipPressure, 500, 20, "serial_arc_replan_relationship_invalid"),
    worldPressure: requiredText(directive.worldPressure, 500, 20, "serial_arc_replan_world_invalid"),
    readerPayoffs: requiredList(directive.readerPayoffs, { min: 2, max: 4, itemMax: 300 }, "serial_arc_replan_payoffs_invalid"),
    rhythmShift: requiredText(directive.rhythmShift, 400, 20, "serial_arc_replan_rhythm_invalid"),
    avoidPatterns: requiredList(directive.avoidPatterns, { min: 3, max: 6, itemMax: 300 }, "serial_arc_replan_avoid_invalid"),
    architectureReferences: normalizeArchitectureReferences(directive.architectureReferences, arcScope, architecture)
  };
  const relevantLongRevealKeys = new Set(array(arcScope.relevantLongReveals).map((item) => String(item?.key || "")).filter(Boolean));
  if (nextArcDirective.architectureReferences.longRevealKeys.some((key) => !relevantLongRevealKeys.has(key))) {
    throw new Error("serial_arc_replan_long_reveal_scope_invalid");
  }

  const plannedVolumeCount = Number(architecture.plannedVolumeCount || 0);
  const currentVolumeNo = Number(arcScope.volumeNo);
  const hypothesisAdjustments = array(source.hypothesisAdjustments).slice(0, 6).map((item) => {
    const value = object(item);
    const volumeNo = integer(value.volumeNo, currentVolumeNo + 1, plannedVolumeCount, null);
    const protectedCommitment = requiredText(value.protectedCommitment, 400, 1, "serial_arc_replan_hypothesis_commitment_invalid");
    if (volumeNo === null || !protectedElements.includes(protectedCommitment)) {
      throw new Error("serial_arc_replan_hypothesis_invalid");
    }
    return {
      volumeNo,
      currentHypothesis: requiredText(value.currentHypothesis, 500, 20, "serial_arc_replan_hypothesis_current_invalid"),
      adjustedDirection: requiredText(value.adjustedDirection, 500, 20, "serial_arc_replan_hypothesis_direction_invalid"),
      evidence: requiredText(value.evidence, 500, 10, "serial_arc_replan_hypothesis_evidence_invalid"),
      protectedCommitment
    };
  });
  if ((requiredBoolean(source.immutableFactsAcknowledged, "serial_arc_replan_immutability_invalid") !== true)
    || requiredBoolean(source.retconRequired, "serial_arc_replan_retcon_invalid") !== false) {
    throw new Error("serial_arc_replan_retcon_forbidden");
  }

  const evidenceInstallments = array(payload.evidence?.installments);
  return {
    schemaVersion: "2026-08-09-v1",
    basedOnArcNo: Number(payload.previousArc?.arcNo || 0),
    targetArcNo: Number(payload.arcNo || 0),
    targetScope: {
      firstEpisodeNo: Number(arcScope.firstEpisodeNo || 0),
      lastEpisodeNo: Number(arcScope.lastEpisodeNo || 0),
      volumeNo: currentVolumeNo
    },
    evidenceEpisodeNos: evidenceInstallments.map((item) => Number(item?.episodeNo)).filter(Number.isFinite),
    immutableFactsAcknowledged: true,
    retconRequired: false,
    protectedCommitmentChecks,
    triggerAssessment,
    strengthsToPreserve,
    weaknessesToRepair,
    nextArcDirective,
    hypothesisAdjustments,
    decisionSummary: requiredText(source.decisionSummary, 900, 40, "serial_arc_replan_summary_invalid")
  };
}

function normalizeArc(source, options = {}) {
  const payload = object(options.payload);
  const arcScope = object(payload.arcScope);
  const seriesArchitecture = object(payload.bible?.narrativeBlueprint?.seriesArchitecture);
  const activeReplan = object(payload.replan);
  const episodePlan = array(source.episodePlan).slice(0, STORYHEAVEN_SERIAL_LIMITS.episodesPerArcMax).map((item) => {
    const value = object(item);
    return {
      episodeNo: integer(value.episodeNo, 1, STORYHEAVEN_SERIAL_LIMITS.internalEpisodeNoMax, null),
      promise: requiredText(value.promise, 300, 10, "serial_arc_episode_promise_invalid"),
      turn: requiredText(value.turn, 300, 10, "serial_arc_episode_turn_invalid"),
      hook: requiredText(value.hook, 300, 10, "serial_arc_episode_hook_invalid")
    };
  });
  const minimumArcEpisodes = arcScope.allowShortBoundaryTail === true ? 1 : STORYHEAVEN_SERIAL_LIMITS.episodesPerArcMin;
  if (episodePlan.length < minimumArcEpisodes || episodePlan.some((item) => item.episodeNo === null)) {
    throw new Error("serial_arc_episode_plan_invalid");
  }
  const episodeNumbers = episodePlan.map((item) => item.episodeNo);
  if (new Set(episodeNumbers).size !== episodeNumbers.length
    || episodeNumbers.some((episodeNo, index) => index > 0 && episodeNo !== episodeNumbers[index - 1] + 1)) {
    throw new Error("serial_arc_episode_plan_not_sequential");
  }
  if (arcScope.firstEpisodeNo && (
    episodeNumbers[0] !== Number(arcScope.firstEpisodeNo)
    || episodeNumbers.at(-1) !== Number(arcScope.lastEpisodeNo)
  )) {
    throw new Error("serial_arc_scope_mismatch");
  }
  const reveals = array(source.reveals).slice(0, 30).map((item, index) => {
    const value = object(item);
    return {
      key: text(value.key, 80) || `reveal-${index + 1}`,
      secret: requiredText(value.secret, 500, 10, "serial_reveal_secret_invalid"),
      introduceEpisode: integer(value.introduceEpisode, 1, STORYHEAVEN_SERIAL_LIMITS.internalEpisodeNoMax, null),
      payoffEpisode: integer(value.payoffEpisode, 1, STORYHEAVEN_SERIAL_LIMITS.internalEpisodeNoMax, null)
    };
  });
  const minimumArcReveals = arcScope.allowShortBoundaryTail === true ? 1 : 3;
  if (reveals.length < minimumArcReveals || reveals.some((item) => item.introduceEpisode === null || item.payoffEpisode === null)) {
    throw new Error("serial_arc_reveals_invalid");
  }
  if (reveals.some((item) => item.payoffEpisode < item.introduceEpisode)) {
    throw new Error("serial_reveal_payoff_order_invalid");
  }
  if (arcScope.firstEpisodeNo && reveals.some((item) => (
    item.introduceEpisode < Number(arcScope.firstEpisodeNo)
    || item.payoffEpisode > Number(arcScope.lastEpisodeNo)
  ))) {
    throw new Error("serial_arc_local_reveal_scope_invalid");
  }
  const longRevealKeys = new Set(array(seriesArchitecture.longReveals).map((item) => String(item?.key || "")).filter(Boolean));
  if (reveals.some((item) => longRevealKeys.has(item.key))) {
    throw new Error("serial_arc_long_reveal_redefinition");
  }
  const architectureReferences = normalizeArchitectureReferences(source.architectureReferences, arcScope, seriesArchitecture);
  const expectedReferences = object(activeReplan.nextArcDirective?.architectureReferences);
  if (activeReplan.sourceJobId) {
    const sameMembers = (actual, expected) => {
      const actualValues = stringList(actual, { max: 20, itemMax: 80 }).sort();
      const expectedValues = stringList(expected, { max: 20, itemMax: 80 }).sort();
      return actualValues.length === expectedValues.length
        && actualValues.every((item, index) => item === expectedValues[index]);
    };
    if (Number(architectureReferences.volumeNo) !== Number(expectedReferences.volumeNo)
      || !sameMembers(architectureReferences.conflictSourceKeys, expectedReferences.conflictSourceKeys)
      || !sameMembers(architectureReferences.characterMilestoneIds, expectedReferences.characterMilestoneIds)
      || !sameMembers(architectureReferences.longRevealKeys, expectedReferences.longRevealKeys)) {
      throw new Error("serial_arc_replan_references_mismatch");
    }
  }
  const narrativePlan = normalizeNarrativePlan(source.narrativePlan);
  if (activeReplan.sourceJobId) {
    const application = object(source.replanApplication);
    const expectedAssets = array(activeReplan.strengthsToPreserve).map((item) => String(item?.asset || "")).filter(Boolean);
    const expectedRisks = array(activeReplan.weaknessesToRepair).map((item) => String(item?.risk || "")).filter(Boolean);
    const preservedAssets = requiredList(application.preservedAssets, { min: 1, max: 6, itemMax: 300 }, "serial_arc_replan_application_assets_invalid");
    const correctedRisks = requiredList(application.correctedRisks, { min: 1, max: 6, itemMax: 300 }, "serial_arc_replan_application_risks_invalid");
    if (String(application.sourceJobId || "") !== String(activeReplan.sourceJobId)
      || expectedAssets.some((item) => !preservedAssets.includes(item))
      || expectedRisks.some((item) => !correctedRisks.includes(item))) {
      throw new Error("serial_arc_replan_application_mismatch");
    }
    narrativePlan.replanApplication = {
      sourceJobId: activeReplan.sourceJobId,
      preservedAssets,
      correctedRisks,
      directiveExecution: requiredText(application.directiveExecution, 700, 30, "serial_arc_replan_application_invalid")
    };
  }
  return {
    arcTitle: requiredText(source.arcTitle, 120, 2, "serial_arc_title_invalid"),
    centralQuestion: requiredText(source.centralQuestion, 500, 20, "serial_arc_question_invalid"),
    midpointReversal: requiredText(source.midpointReversal, 800, 20, "serial_arc_midpoint_invalid"),
    endingTruth: requiredText(source.endingTruth, 800, 20, "serial_arc_ending_invalid"),
    episodePlan,
    reveals,
    architectureReferences,
    narrativePlan
  };
}

function normalizeEpisodeCard(source, options = {}) {
  const scenes = array(source.scenes).slice(0, STORYHEAVEN_SERIAL_LIMITS.scenesMax).map((item, index) => {
    const value = object(item);
    return {
      sceneNo: integer(value.sceneNo, 1, STORYHEAVEN_SERIAL_LIMITS.scenesMax, index + 1),
      goal: requiredText(value.goal, 300, 5, "serial_scene_goal_invalid"),
      conflict: requiredText(value.conflict, 300, 5, "serial_scene_conflict_invalid"),
      change: requiredText(value.change, 300, 5, "serial_scene_change_invalid"),
      location: requiredText(value.location, 160, 2, "serial_scene_location_invalid"),
      pov: requiredText(value.pov, 100, 1, "serial_scene_pov_invalid"),
      spatialAnchor: requiredText(value.spatialAnchor, 400, 10, "serial_scene_spatial_anchor_invalid"),
      characterBlocking: requiredText(value.characterBlocking, 400, 10, "serial_scene_character_blocking_invalid"),
      sensoryAnchor: requiredText(value.sensoryAnchor, 300, 5, "serial_scene_sensory_anchor_invalid"),
      visualTurn: requiredText(value.visualTurn, 400, 10, "serial_scene_visual_turn_invalid"),
      cameraIntent: text(value.cameraIntent, 240)
    };
  });
  if (scenes.length < STORYHEAVEN_SERIAL_LIMITS.scenesMin) throw new Error("serial_episode_scenes_invalid");
  const sceneNumbers = scenes.map((item) => item.sceneNo);
  if (new Set(sceneNumbers).size !== sceneNumbers.length
    || sceneNumbers.some((sceneNo, index) => sceneNo !== index + 1)) {
    throw new Error("serial_episode_scenes_not_sequential");
  }
  const episodeNo = integer(source.episodeNo, 1, STORYHEAVEN_SERIAL_LIMITS.internalEpisodeNoMax, null);
  const payload = object(options.payload);
  const direction = narrativeDirectionFromPayload(payload);
  const tonePlan = normalizeTonePlan(source.tonePlan, direction, scenes);
  const rewriteMemoryPlan = object(payload.rewriteTarget?.continuityMemoryPlan);
  const currentCardMemoryPlan = object(payload.currentCard?.continuityMemoryPlan);
  const preservedMemoryPlan = Object.keys(rewriteMemoryPlan).length
    ? rewriteMemoryPlan
    : currentCardMemoryPlan;
  if (direction?.humorMode === "none" && source.episodeMode === "humor") throw new Error("serial_tone_humor_forbidden");
  const developmentV2 = Object.keys(object(payload.bible?.concept?.storyCore)).length > 0;
  const ruleApplicationProofs = developmentV2
    ? normalizeRuleApplicationProofs(source.ruleApplicationProofs, payload.bible?.worldRules, scenes)
    : [];
  const causalCheckpoints = developmentV2
    ? normalizeCausalCheckpoints(source.causalCheckpoints, scenes)
    : [];
  if (payload.episodeNo && episodeNo !== Number(payload.episodeNo)) {
    throw new Error("serial_episode_card_number_mismatch");
  }
  return {
    episodeNo,
    ...(tonePlan ? { tonePlan } : {}),
    ...(developmentV2 ? {
      episodeMode: requiredEnum(source.episodeMode, ["propulsion", "bonding", "discovery", "aftermath", "humor", "dread", "wonder", "training"], "serial_episode_mode_invalid")
    } : {}),
    promise: requiredText(source.promise, 300, 10, "serial_episode_promise_invalid"),
    openingDisturbance: requiredText(source.openingDisturbance, 500, 10, "serial_episode_opening_invalid"),
    ...(developmentV2 ? {
      dramaticCore: normalizeDramaticCore(source.dramaticCore),
      continuityMemoryPlan: Object.keys(preservedMemoryPlan).length
        ? structuredClone(preservedMemoryPlan)
        : normalizeContinuityMemoryPlan(
            source.continuityMemoryPlan,
            payload.bible?.narrativeBlueprint?.serialMemory
          ),
      ruleApplicationProofs,
      causalCheckpoints
    } : {}),
    scenes,
    payoff: requiredText(source.payoff, 500, 10, "serial_episode_payoff_invalid"),
    hook: requiredText(source.hook, 500, 10, "serial_episode_hook_invalid"),
    knowledgeBefore: stringList(source.knowledgeBefore, { max: 30, itemMax: 300 }),
    canonReferences: stringList(source.canonReferences, { max: 40, itemMax: 80 }),
    techniquePlan: normalizeTechniquePlan(source.techniquePlan),
    prologueDisclosurePlan: normalizePrologueDisclosurePlan(
      source.prologueDisclosurePlan,
      episodeNo,
      payload.bible?.narrativeBlueprint?.seriesArchitecture
    )
  };
}

function normalizeCausalCheckpoints(value, scenes) {
  const sceneNumbers = new Set(scenes.map((scene) => scene.sceneNo));
  const checkpoints = array(value).slice(0, STORYHEAVEN_SERIAL_LIMITS.scenesMax).map((item) => {
    const source = object(item);
    const sceneNo = integer(source.sceneNo, 1, STORYHEAVEN_SERIAL_LIMITS.scenesMax, null);
    if (!sceneNumbers.has(sceneNo)) throw new Error("serial_causal_checkpoint_scene_invalid");
    return {
      sceneNo,
      outcome: requiredText(source.outcome, 400, 10, "serial_causal_checkpoint_outcome_invalid"),
      setupEvidence: requiredText(source.setupEvidence, 500, 10, "serial_causal_checkpoint_setup_invalid"),
      setupPlacement: requiredText(source.setupPlacement, 300, 10, "serial_causal_checkpoint_placement_invalid"),
      actor: requiredText(source.actor, 120, 1, "serial_causal_checkpoint_actor_invalid"),
      action: requiredText(source.action, 400, 10, "serial_causal_checkpoint_action_invalid"),
      result: requiredText(source.result, 400, 10, "serial_causal_checkpoint_result_invalid"),
      remainingConsequence: requiredText(source.remainingConsequence, 400, 10, "serial_causal_checkpoint_consequence_invalid"),
      forbiddenShortcut: requiredText(source.forbiddenShortcut, 400, 10, "serial_causal_checkpoint_shortcut_invalid")
    };
  });
  const checkpointScenes = checkpoints.map((item) => item.sceneNo);
  if (checkpoints.length !== scenes.length
    || new Set(checkpointScenes).size !== checkpointScenes.length
    || scenes.some((scene) => !checkpointScenes.includes(scene.sceneNo))) {
    throw new Error("serial_causal_checkpoints_incomplete");
  }
  return checkpoints.sort((left, right) => left.sceneNo - right.sceneNo);
}

function normalizeRuleApplicationProofs(value, worldRulesValue, scenes) {
  const worldRules = new Set(array(worldRulesValue).map((item) => String(item || "").trim()).filter(Boolean));
  const sceneNumbers = new Set(scenes.map((scene) => scene.sceneNo));
  const proofs = array(value).slice(0, 4).map((item) => {
    const source = object(item);
    const sceneNo = integer(source.sceneNo, 1, STORYHEAVEN_SERIAL_LIMITS.scenesMax, null);
    const ruleText = requiredText(source.ruleText, 500, 5, "serial_rule_proof_rule_invalid");
    if (!sceneNumbers.has(sceneNo) || !worldRules.has(ruleText)) throw new Error("serial_rule_proof_reference_invalid");
    return {
      sceneNo,
      ruleText,
      actor: requiredText(source.actor, 120, 1, "serial_rule_proof_actor_invalid"),
      target: requiredText(source.target, 160, 1, "serial_rule_proof_target_invalid"),
      eligibilityEvidence: requiredText(source.eligibilityEvidence, 500, 20, "serial_rule_proof_eligibility_invalid"),
      evidencePlacement: requiredText(source.evidencePlacement, 300, 10, "serial_rule_proof_placement_invalid"),
      triggerAction: requiredText(source.triggerAction, 400, 10, "serial_rule_proof_trigger_invalid"),
      allowedEffect: requiredText(source.allowedEffect, 400, 10, "serial_rule_proof_effect_invalid"),
      remainingCost: requiredText(source.remainingCost, 400, 10, "serial_rule_proof_cost_invalid")
    };
  });
  if (!proofs.length) throw new Error("serial_rule_application_proofs_invalid");
  return proofs;
}

function normalizeDramaticCore(value) {
  const source = object(value);
  return {
    desire: requiredText(source.desire, 300, 10, "serial_dramatic_core_desire_invalid"),
    obstacle: requiredText(source.obstacle, 400, 10, "serial_dramatic_core_obstacle_invalid"),
    choice: requiredText(source.choice, 400, 10, "serial_dramatic_core_choice_invalid"),
    cost: requiredText(source.cost, 400, 10, "serial_dramatic_core_cost_invalid"),
    stateChange: requiredText(source.stateChange, 400, 10, "serial_dramatic_core_change_invalid"),
    emotionalTurn: requiredText(source.emotionalTurn, 400, 10, "serial_dramatic_core_emotion_invalid"),
    imageAnchor: requiredText(source.imageAnchor, 400, 10, "serial_dramatic_core_image_invalid"),
    subtextQuestion: requiredText(source.subtextQuestion, 400, 10, "serial_dramatic_core_subtext_invalid")
  };
}

function normalizeContinuityMemoryPlan(value, memoryValue) {
  const source = object(value);
  const memory = object(memoryValue);
  const existingPromiseKeys = new Set(array(memory.unresolvedReaderPromises).map((item) => String(object(item).key || "")));
  const existingDebtKeys = new Set(array(memory.emotionalDebts).map((item) => String(object(item).key || "")));
  const addressedPromiseKeys = [...new Set(stringList(source.addressedPromiseKeys, { max: 4, itemMax: 80 }))];
  const paidDebtKeys = [...new Set(stringList(source.paidDebtKeys, { max: 4, itemMax: 80 }))];
  if (addressedPromiseKeys.some((key) => !existingPromiseKeys.has(key))) {
    throw new Error("serial_memory_promise_reference_invalid");
  }
  if (paidDebtKeys.some((key) => !existingDebtKeys.has(key))) {
    throw new Error("serial_memory_debt_reference_invalid");
  }
  const newReaderPromises = array(source.newReaderPromises).slice(0, 2).map((item) => {
    const entry = object(item);
    const key = requiredText(entry.key, 80, 8, "serial_memory_promise_key_invalid");
    if (!/^promise-[a-z0-9-]+$/u.test(key) || existingPromiseKeys.has(key)) {
      throw new Error("serial_memory_promise_key_invalid");
    }
    return {
      key,
      promise: requiredText(entry.promise, 400, 20, "serial_memory_promise_invalid"),
      expectedWindow: requiredEnum(entry.expectedWindow, ["next_episode", "this_arc", "later_arc"], "serial_memory_promise_window_invalid")
    };
  });
  if (newReaderPromises.length < 1
    || new Set(newReaderPromises.map((item) => item.key)).size !== newReaderPromises.length) {
    throw new Error("serial_memory_promises_invalid");
  }
  const emotionalDebtsCreated = array(source.emotionalDebtsCreated).slice(0, 2).map((item) => {
    const entry = object(item);
    const key = requiredText(entry.key, 80, 5, "serial_memory_debt_key_invalid");
    if (!/^debt-[a-z0-9-]+$/u.test(key) || existingDebtKeys.has(key)) {
      throw new Error("serial_memory_debt_key_invalid");
    }
    return {
      key,
      debt: requiredText(entry.debt, 400, 20, "serial_memory_debt_invalid"),
      owner: requiredText(entry.owner, 120, 1, "serial_memory_debt_owner_invalid"),
      pressure: requiredText(entry.pressure, 400, 20, "serial_memory_debt_pressure_invalid")
    };
  });
  if (new Set(emotionalDebtsCreated.map((item) => item.key)).size !== emotionalDebtsCreated.length) {
    throw new Error("serial_memory_debts_invalid");
  }
  return {
    addressedPromiseKeys,
    newReaderPromises,
    paidDebtKeys,
    emotionalDebtsCreated,
    patternToPreserve: requiredText(source.patternToPreserve, 400, 10, "serial_memory_preserve_pattern_invalid"),
    patternToVary: requiredText(source.patternToVary, 400, 10, "serial_memory_vary_pattern_invalid")
  };
}

function normalizeDraft(source, rewritten, options = {}) {
  const draft = {
    title: requiredText(source.title, 120, 1, "serial_draft_title_invalid"),
    summary: requiredText(source.summary, 1_000, 20, "serial_draft_summary_invalid"),
    body: requiredText(source.body, 80_000, 500, "serial_draft_body_invalid", { preserveNewlines: true }),
    sceneRanges: array(source.sceneRanges).slice(0, STORYHEAVEN_SERIAL_LIMITS.scenesMax).map((item) => {
      const value = object(item);
      return {
        sceneNo: integer(value.sceneNo, 1, STORYHEAVEN_SERIAL_LIMITS.scenesMax, null),
        startParagraph: integer(value.startParagraph, 1, 240, null),
        endParagraph: integer(value.endParagraph, 1, 240, null)
      };
    }),
    newCanonFacts: array(source.newCanonFacts).slice(0, 30).map((item, index) => {
      const value = object(item);
      return {
        key: text(value.key, 80) || `fact-${index + 1}`,
        category: text(value.category, 40) || "event",
        value: requiredText(value.value, 500, 5, "serial_canon_fact_invalid")
      };
    }),
    revealUpdates: array(source.revealUpdates).slice(0, 20).map((item) => {
      const value = object(item);
      return {
        key: requiredText(value.key, 80, 1, "serial_reveal_key_invalid"),
        status: ["planned", "seeded", "revealed", "retired"].includes(value.status) ? value.status : "seeded"
      };
    })
  };
  if (draft.sceneRanges.length < STORYHEAVEN_SERIAL_LIMITS.scenesMin) throw new Error("serial_scene_ranges_invalid");
  const sceneRangeNumbers = draft.sceneRanges.map((item) => item.sceneNo);
  const paragraphCount = draft.body.split(/\n{2,}/u).map((item) => item.trim()).filter(Boolean).length;
  const finalRange = draft.sceneRanges.at(-1);
  const validStarts = draft.sceneRanges.every((item, index) => (
    item.sceneNo === index + 1 && item.startParagraph !== null && item.endParagraph !== null
    && item.endParagraph >= item.startParagraph && item.startParagraph <= paragraphCount
    && item.startParagraph === (index === 0 ? 1 : draft.sceneRanges[index - 1].endParagraph + 1)
  ));
  // The last scene owns the remaining paragraphs; counting its end needs no model call.
  if (validStarts) finalRange.endParagraph = paragraphCount;
  const sceneRangesCoverBody = draft.sceneRanges.every((item, index) => (
    item.sceneNo === index + 1
    && item.startParagraph === (index === 0 ? 1 : draft.sceneRanges[index - 1].endParagraph + 1)
  )) && draft.sceneRanges.at(-1)?.endParagraph === paragraphCount;
  if (draft.sceneRanges.some((item) => item.sceneNo === null
      || item.startParagraph === null
      || item.endParagraph === null
      || item.endParagraph < item.startParagraph)
    || new Set(sceneRangeNumbers).size !== sceneRangeNumbers.length
    || !sceneRangesCoverBody) {
    throw new Error("serial_scene_ranges_invalid");
  }
  const payload = object(options.payload);
  if (Number(payload.episodeNo) === 1) {
    const protectedKeys = new Set(array(
      payload.episodeCard?.prologueDisclosurePlan?.mustNotAnswerRevealKeys
      || payload.bible?.narrativeBlueprint?.seriesArchitecture?.prologueDisclosure?.mustNotAnswerRevealKeys
    ).map((key) => String(key || "")).filter(Boolean));
    if (draft.revealUpdates.some((item) => item.status === "revealed" && protectedKeys.has(item.key))) {
      throw new Error("serial_prologue_protected_reveal_exposed");
    }
  }
  if (rewritten) {
    draft.changes = array(source.changes).slice(0, 20).map((item) => {
      const value = object(item);
      return {
        sceneNo: integer(value.sceneNo, 1, STORYHEAVEN_SERIAL_LIMITS.scenesMax, null),
        reason: requiredText(value.reason, 500, 5, "serial_rewrite_reason_invalid")
      };
    });
    if (!draft.changes.length) throw new Error("serial_rewrite_changes_required");
  }
  const obligations = array(object(payload.repairLedger).obligations);
  if (obligations.length) {
    const expectedKeys = obligations.map((item) => requiredText(object(item).key, 80, 8, "serial_repair_key_invalid"));
    draft.repairEvidence = array(source.repairEvidence).slice(0, 30).map((item) => {
      const evidence = object(item);
      const key = requiredText(evidence.key, 80, 8, "serial_repair_evidence_key_invalid");
      const quote = requiredText(evidence.quote, 500, 8, "serial_repair_evidence_quote_invalid");
      if (!normalizedTextIncludes(draft.body, quote)) throw new Error("serial_repair_evidence_missing_from_draft");
      return {
        key,
        sceneNo: integer(evidence.sceneNo, 1, STORYHEAVEN_SERIAL_LIMITS.scenesMax, null),
        quote,
        explanation: requiredText(evidence.explanation, 500, 10, "serial_repair_evidence_explanation_invalid")
      };
    });
    const suppliedKeys = draft.repairEvidence.map((item) => item.key);
    if (new Set(suppliedKeys).size !== suppliedKeys.length
      || expectedKeys.some((key) => !suppliedKeys.includes(key))
      || suppliedKeys.some((key) => !expectedKeys.includes(key))) {
      throw new Error("serial_repair_evidence_incomplete");
    }
  }
  return draft;
}

function normalizeLinePolish(source, options = {}) {
  const originalSource = object(object(options.payload).draft);
  if (!originalSource.body) throw new Error("serial_line_polish_original_missing");
  if (String(source.body || "").split(/\n{2,}/u).filter((item) => item.trim()).length
    !== String(originalSource.body).split(/\n{2,}/u).filter((item) => item.trim()).length) {
    throw new Error("serial_line_polish_paragraph_structure_mutated");
  }
  const original = normalizeDraft(originalSource, false, {
    ...options,
    payload: { ...object(options.payload), repairLedger: null }
  });
  const polished = normalizeDraft(source, true, options);
  if (polished.title !== original.title || polished.summary !== original.summary) {
    throw new Error("serial_line_polish_metadata_mutated");
  }
  if (JSON.stringify(polished.sceneRanges) !== JSON.stringify(original.sceneRanges)) {
    throw new Error("serial_line_polish_scene_ranges_mutated");
  }
  if (JSON.stringify(polished.newCanonFacts) !== JSON.stringify(original.newCanonFacts)
    || JSON.stringify(polished.revealUpdates) !== JSON.stringify(original.revealUpdates)) {
    throw new Error("serial_line_polish_story_state_mutated");
  }
  const originalParagraphCount = original.body.split(/\n{2,}/u).filter((item) => item.trim()).length;
  const polishedParagraphCount = polished.body.split(/\n{2,}/u).filter((item) => item.trim()).length;
  if (polishedParagraphCount !== originalParagraphCount) {
    throw new Error("serial_line_polish_paragraph_structure_mutated");
  }
  if (polished.body === original.body) throw new Error("serial_line_polish_unchanged");
  return polished;
}

function normalizeEditorialReview(source, options = {}) {
  const scoresSource = object(source.scores);
  const reviewDraftBody = String(object(object(options.payload).draft).body || "");
  const toneAssessment = normalizeToneAssessment(source.toneAssessment, narrativeDirectionFromPayload(options.payload), reviewDraftBody);
  const scores = {};
  for (const key of Object.keys(STORYHEAVEN_SERIAL_LIMITS.quality)) {
    const score = integer(scoresSource[key], 0, 100, null);
    if (score === null) throw new Error(`serial_review_${key}_invalid`);
    scores[key] = score;
  }
  const decision = ["approved", "rewrite_required", "blocked"].includes(source.decision)
    ? source.decision
    : "rewrite_required";
  const issues = array(source.issues).slice(0, 30).map((item) => {
    const value = object(item);
    return {
      code: text(value.code, 50) || "editorial_issue",
      severity: ["info", "warning", "critical"].includes(value.severity) ? value.severity : "warning",
      sceneNo: integer(value.sceneNo, 1, STORYHEAVEN_SERIAL_LIMITS.scenesMax, null),
      evidence: requiredText(value.evidence, 500, 5, "serial_review_evidence_invalid"),
      suggestion: requiredText(value.suggestion, 500, 5, "serial_review_suggestion_invalid")
    };
  }).filter((editorialIssue) => {
    const foreignTokens = findForeignScriptRuns(editorialIssue.evidence);
    return !foreignTokens.length || foreignTokens.every((entry) => reviewDraftBody.includes(entry.text));
  });
  if (decision !== "approved" && !issues.length) throw new Error("serial_review_issues_required");
  if (decision === "rewrite_required" && !array(source.rewriteScenes).length) {
    throw new Error("serial_review_rewrite_scenes_required");
  }
  const scoreEvidenceSource = object(source.scoreEvidence);
  const scoreEvidence = {};
  for (const key of Object.keys(STORYHEAVEN_SERIAL_LIMITS.quality)) {
    scoreEvidence[key] = requiredList(scoreEvidenceSource[key], { min: 1, max: 4, itemMax: 300 }, `serial_review_${key}_evidence_invalid`);
  }
  const audienceLenses = array(source.audienceLenses).slice(0, 3).map((item) => {
    const value = object(item);
    return {
      lens: requiredText(value.lens, 80, 2, "serial_review_lens_invalid"),
      reaction: requiredText(value.reaction, 300, 10, "serial_review_reaction_invalid"),
      continueReason: text(value.continueReason, 300),
      dropRisk: text(value.dropRisk, 300)
    };
  });
  if (audienceLenses.length !== 3) throw new Error("serial_review_audience_lenses_invalid");
  const developmentV2 = Object.keys(object(object(options.payload).bible?.concept?.storyCore)).length > 0;
  const proseStyle = expectedProseStyle(options);
  const styleAssessment = proseStyle ? normalizeStyleAssessment(source.styleAssessment, proseStyle) : null;
  const suppliedCriticPacket = object(object(options.payload).criticPacket);
  const criticPanels = developmentV2
    ? normalizeCriticPanels(Object.keys(suppliedCriticPacket).length ? suppliedCriticPacket : source.criticPanels)
    : null;
  const comparativeVerdictSource = object(source.comparativeVerdict);
  const wouldReadNext = developmentV2
    ? requiredBoolean(comparativeVerdictSource.wouldReadNext, "serial_review_would_read_next_invalid")
    : null;
  if (developmentV2 && decision === "approved" && !wouldReadNext) {
    throw new Error("serial_review_next_read_approval_invalid");
  }
  const rewriteScenes = [...new Set(array(source.rewriteScenes)
    .map((value) => integer(value, 1, STORYHEAVEN_SERIAL_LIMITS.scenesMax, null))
    .filter(Boolean))];
  if (developmentV2 && !wouldReadNext && decision === "rewrite_required" && !rewriteScenes.length) {
    throw new Error("serial_review_next_read_rewrite_scenes_required");
  }
  const repairObligations = array(object(object(options.payload).repairLedger).obligations);
  const repairVerification = repairObligations.length
    ? normalizeRepairVerification(
        source.repairVerification,
        repairObligations,
        reviewDraftBody,
        array(object(options.payload).repairEvidence)
      )
    : [];
  if (decision === "approved" && repairVerification.some((item) => item.status !== "resolved")) {
    throw new Error("serial_review_repair_unresolved_approval_invalid");
  }
  return {
    decision,
    ...(toneAssessment ? { toneAssessment } : {}),
    scores,
    safetyPassed: source.safetyPassed === true,
    summary: requiredText(source.summary, 1_000, 10, "serial_review_summary_invalid"),
    issues: toneAssessment?.fitsDirection === false ? [...issues, {
      code: "narrative_direction_mismatch", severity: "critical", sceneNo: null,
      evidence: toneAssessment.evidence.join(" / "), suggestion: toneAssessment.summary
    }] : issues,
    rewriteScenes,
    ...(repairVerification.length ? { repairVerification } : {}),
    scoreEvidence,
    audienceLenses,
    ...(styleAssessment ? { styleAssessment } : {}),
    ...(developmentV2 ? {
      criticPanels,
      comparativeVerdict: {
        strongestAsset: requiredText(comparativeVerdictSource.strongestAsset, 500, 20, "serial_review_strongest_asset_invalid"),
        weakestAsset: requiredText(comparativeVerdictSource.weakestAsset, 500, 20, "serial_review_weakest_asset_invalid"),
        genericnessSignals: stringList(comparativeVerdictSource.genericnessSignals, { max: 5, itemMax: 300 }),
        wouldReadNext,
        wouldReadNextReason: requiredText(comparativeVerdictSource.wouldReadNextReason, 600, 30, "serial_review_next_read_reason_invalid"),
        rewritePriority: requiredText(comparativeVerdictSource.rewritePriority, 500, 20, "serial_review_priority_invalid")
      }
    } : {})
  };
}

function normalizeRepairVerification(value, obligations, draftBody, suppliedEvidence = []) {
  const expectedKeys = obligations.map((item) => requiredText(object(item).key, 80, 8, "serial_repair_key_invalid"));
  const evidenceByKey = new Map(suppliedEvidence.map((item) => [String(object(item).key || ""), object(item)]));
  const verification = array(value).slice(0, 30).map((item) => {
    const source = object(item);
    const key = requiredText(source.key, 80, 8, "serial_review_repair_key_invalid");
    const status = requiredEnum(source.status, ["resolved", "unresolved"], "serial_review_repair_status_invalid");
    let evidence = requiredText(source.evidence, 500, 8, "serial_review_repair_evidence_invalid");
    if (status === "resolved" && !normalizedTextIncludes(draftBody, evidence)) {
      const writerQuote = text(evidenceByKey.get(key)?.quote, 500);
      if (!writerQuote || !normalizedTextIncludes(draftBody, writerQuote)) {
        throw new Error("serial_review_repair_evidence_missing");
      }
      evidence = writerQuote;
    }
    return {
      key,
      status,
      evidence,
      note: requiredText(source.note, 500, 10, "serial_review_repair_note_invalid")
    };
  });
  const suppliedKeys = verification.map((item) => item.key);
  if (new Set(suppliedKeys).size !== suppliedKeys.length
    || expectedKeys.some((key) => !suppliedKeys.includes(key))
    || suppliedKeys.some((key) => !expectedKeys.includes(key))) {
    throw new Error("serial_review_repair_verification_incomplete");
  }
  return verification;
}

function normalizedTextIncludes(body, quote) {
  const normalize = (value) => String(value || "").normalize("NFC").replace(/\s+/gu, " ").trim();
  return normalize(body).includes(normalize(quote));
}

function normalizeStyleAssessment(value, proseStyle) {
  const source = object(value);
  const scoreSource = object(source.scores);
  const evidenceSource = object(source.evidence);
  const scores = {};
  const evidence = {};
  for (const key of Object.keys(STORYHEAVEN_PROSE_STYLE_QUALITY)) {
    const score = integer(scoreSource[key], 0, 100, null);
    if (score === null) throw new Error(`serial_review_style_${key}_invalid`);
    scores[key] = score;
    evidence[key] = requiredList(evidenceSource[key], { min: 1, max: 3, itemMax: 300 }, `serial_review_style_${key}_evidence_invalid`);
  }
  return {
    profileId: proseStyle.resolvedId,
    profileLabel: proseStyle.label,
    scores,
    evidence,
    summary: requiredText(source.summary, 600, 20, "serial_review_style_summary_invalid")
  };
}

function normalizeEditorialCritique(source, options = {}) {
  const roles = ["character", "relationship", "serialMomentum", "worldCausality", "sceneExpression", "skepticalReader"];
  const criticRole = requiredEnum(source.criticRole, roles, "serial_critic_role_invalid");
  const expectedRole = String(object(options.payload).criticRole || "");
  if (criticRole !== expectedRole) throw new Error("serial_critic_role_mismatch");
  return { criticRole, panel: normalizeCriticPanel(source.panel, criticRole) };
}

function normalizeCriticPanels(value) {
  const source = object(value);
  const panelNames = ["character", "relationship", "serialMomentum", "worldCausality", "sceneExpression", "skepticalReader"];
  return Object.fromEntries(panelNames.map((panelName) => [
    panelName,
    normalizeCriticPanel(source[panelName], panelName)
  ]));
}

function normalizeCriticPanel(value, panelName) {
  const panel = object(value);
  return {
    verdict: requiredEnum(panel.verdict, ["strong", "mixed", "weak"], `serial_review_${panelName}_verdict_invalid`),
    evidence: requiredList(panel.evidence, { min: 1, max: 3, itemMax: 400 }, `serial_review_${panelName}_evidence_invalid`),
    fatalRisk: text(panel.fatalRisk, 400) || "없음",
    nextAction: requiredText(panel.nextAction, 500, 10, `serial_review_${panelName}_action_invalid`)
  };
}

function expectedSeriesPlan(options = {}) {
  const payload = object(options.payload);
  const source = object(
    options.seriesPlan
    || payload.seriesPlan
    || payload.schedule?.policy?.seriesPlan
    || payload.concept?.seriesPlan
    || payload.bible?.narrativeBlueprint?.seriesPlan
  );
  return seriesPlan(source.totalVolumes, source.episodesPerVolume);
}

function normalizeSeriesArchitecture(value, plan, characters) {
  const source = object(value);
  const conflictSources = array(source.renewableConflictSources).slice(0, 12).map((item, index) => {
    const conflict = object(item);
    return {
      key: text(conflict.key, 80) || `conflict-${index + 1}`,
      source: requiredText(conflict.source, 400, 2, "serial_architecture_conflict_source_invalid"),
      pressure: requiredText(conflict.pressure, 400, 5, "serial_architecture_conflict_pressure_invalid"),
      variationRule: requiredText(conflict.variationRule, 400, 5, "serial_architecture_conflict_variation_invalid"),
      exhaustionGuard: requiredText(conflict.exhaustionGuard, 400, 5, "serial_architecture_conflict_guard_invalid")
    };
  });
  if (conflictSources.length < 5 || hasDuplicateKeys(conflictSources)) {
    throw new Error("serial_architecture_conflicts_invalid");
  }

  const characterIds = new Set(characters.map((item) => item.id));
  const characterArcs = array(source.characterArcs).slice(0, 12).map((item, index) => {
    const arc = object(item);
    const milestones = array(arc.milestones).slice(0, plan.totalVolumes).map((entry, milestoneIndex) => {
      const milestone = object(entry);
      return {
        id: text(milestone.id, 80) || `character-arc-${index + 1}-volume-${milestoneIndex + 1}`,
        volumeNo: integer(milestone.volumeNo, 1, plan.totalVolumes, null),
        turn: requiredText(milestone.turn, 400, 10, "serial_architecture_character_milestone_invalid")
      };
    });
    const minimumMilestones = Math.min(3, plan.totalVolumes);
    if (milestones.length < minimumMilestones
      || milestones.some((entry) => entry.volumeNo === null)
      || hasDuplicateKeys(milestones)
      || new Set(milestones.map((entry) => entry.volumeNo)).size !== milestones.length) {
      throw new Error("serial_architecture_character_milestones_invalid");
    }
    return {
      id: text(arc.id, 80) || `character-arc-${index + 1}`,
      characterId: requiredText(arc.characterId, 50, 1, "serial_architecture_character_id_invalid"),
      startState: requiredText(arc.startState, 400, 10, "serial_architecture_character_start_invalid"),
      falseBelief: requiredText(arc.falseBelief, 400, 10, "serial_architecture_character_belief_invalid"),
      endState: requiredText(arc.endState, 400, 10, "serial_architecture_character_end_invalid"),
      milestones
    };
  });
  if (characterArcs.length < Math.min(2, characters.length)
    || hasDuplicateKeys(characterArcs)
    || new Set(characterArcs.map((item) => item.characterId)).size !== characterArcs.length
    || characterArcs.some((item) => !characterIds.has(item.characterId))) {
    throw new Error("serial_architecture_character_arcs_invalid");
  }
  const milestoneIds = new Set(characterArcs.flatMap((item) => item.milestones.map((entry) => entry.id)));
  if (milestoneIds.size !== characterArcs.reduce((sum, item) => sum + item.milestones.length, 0)) {
    throw new Error("serial_architecture_character_milestone_ids_invalid");
  }
  const coveredVolumes = new Set(characterArcs.flatMap((item) => item.milestones.map((entry) => entry.volumeNo)));
  if (coveredVolumes.size !== plan.totalVolumes) {
    throw new Error("serial_architecture_character_volume_coverage_invalid");
  }

  const minimumLongReveals = plan.totalVolumes === 1 ? 2 : Math.min(6, Math.max(4, Math.ceil(plan.totalVolumes / 3)));
  const longReveals = array(source.longReveals).slice(0, 24).map((item, index) => {
    const reveal = object(item);
    const seedVolume = integer(reveal.seedVolume, 0, plan.totalVolumes, null);
    const payoffVolume = integer(reveal.payoffVolume, 1, plan.totalVolumes, null);
    const seedEpisodeWithinVolume = seedVolume === 0
      ? 0
      : integer(reveal.seedEpisodeWithinVolume, 1, plan.episodesPerVolume, null);
    const payoffEpisodeWithinVolume = integer(reveal.payoffEpisodeWithinVolume, 1, plan.episodesPerVolume, null);
    const deepenVolumes = [...new Set(array(reveal.deepenVolumes)
      .map((entry) => integer(entry, 1, plan.totalVolumes, null))
      .filter((entry) => entry !== null
        && entry >= Math.max(1, seedVolume ?? 1)
        && (payoffVolume === null || entry < payoffVolume)))].sort((a, b) => a - b);
    if (seedVolume === null || payoffVolume === null || seedEpisodeWithinVolume === null
      || payoffEpisodeWithinVolume === null || seedVolume > payoffVolume
    ) {
      throw new Error("serial_architecture_long_reveal_schedule_invalid");
    }
    const introduceEpisode = seedVolume === 0
      ? 1
      : ((seedVolume - 1) * plan.episodesPerVolume) + seedEpisodeWithinVolume + 1;
    const payoffEpisode = ((payoffVolume - 1) * plan.episodesPerVolume) + payoffEpisodeWithinVolume + 1;
    return {
      key: text(reveal.key, 80) || `series-reveal-${index + 1}`,
      secret: requiredText(reveal.secret, 700, 10, "serial_architecture_long_reveal_secret_invalid"),
      seedVolume,
      seedEpisodeWithinVolume,
      deepenVolumes,
      payoffVolume,
      payoffEpisodeWithinVolume,
      introduceEpisode,
      payoffEpisode,
      payoffConsequence: requiredText(reveal.payoffConsequence, 500, 10, "serial_architecture_long_reveal_consequence_invalid")
    };
  });
  if (longReveals.length < minimumLongReveals
    || hasDuplicateKeys(longReveals)
    || longReveals.some((item) => !item.key.startsWith("series-"))) {
    throw new Error("serial_architecture_long_reveals_invalid");
  }
  if (plan.totalVolumes > 1) {
    const firstVolumePayoffs = longReveals.filter((item) => item.payoffVolume === 1).length;
    if (firstVolumePayoffs / longReveals.length > 0.25
      || !longReveals.some((item) => item.payoffVolume > Math.ceil(plan.totalVolumes / 2))
      || !longReveals.some((item) => item.payoffVolume === plan.totalVolumes)
      || !longReveals.some((item) => item.seedVolume === 0)) {
      throw new Error("serial_architecture_long_reveal_distribution_invalid");
    }
  }

  const conflictKeys = new Set(conflictSources.map((item) => item.key));
  const longRevealKeys = new Set(longReveals.map((item) => item.key));
  const volumePlan = array(source.volumePlan).map((item) => object(item));
  if (volumePlan.length !== plan.totalVolumes) throw new Error("serial_architecture_volume_count_invalid");
  const normalizedVolumes = volumePlan.map((volume, index) => {
    const volumeNo = integer(volume.volumeNo, 1, plan.totalVolumes, null);
    const volumeConflictKeys = requiredList(volume.conflictSourceKeys, { min: 1, max: 6, itemMax: 80 }, "serial_architecture_volume_conflicts_invalid");
    const volumeMilestoneIds = characterArcs.flatMap((arc) => arc.milestones
      .filter((milestone) => milestone.volumeNo === volumeNo)
      .map((milestone) => milestone.id));
    const protectedRevealKeys = longReveals
      .filter((reveal) => reveal.payoffVolume > volumeNo)
      .map((reveal) => reveal.key);
    if (volumeNo !== index + 1
      || volumeConflictKeys.some((key) => !conflictKeys.has(key))
      || volumeMilestoneIds.length < 1) {
      throw new Error("serial_architecture_volume_references_invalid");
    }
    const mainEpisodeStart = ((volumeNo - 1) * plan.episodesPerVolume) + 1;
    const mainEpisodeEnd = volumeNo * plan.episodesPerVolume;
    return {
      volumeNo,
      mainEpisodeStart,
      mainEpisodeEnd,
      internalEpisodeStart: mainEpisodeStart + 1,
      internalEpisodeEnd: mainEpisodeEnd + 1,
      role: requiredText(volume.role, 500, 10, "serial_architecture_volume_role_invalid"),
      openingState: requiredText(volume.openingState, 500, 10, "serial_architecture_volume_opening_invalid"),
      mainGoal: requiredText(volume.mainGoal, 500, 10, "serial_architecture_volume_goal_invalid"),
      antagonistPressure: requiredText(volume.antagonistPressure, 500, 10, "serial_architecture_volume_pressure_invalid"),
      midpointTurn: requiredText(volume.midpointTurn, 500, 10, "serial_architecture_volume_midpoint_invalid"),
      climax: requiredText(volume.climax, 500, 10, "serial_architecture_volume_climax_invalid"),
      irreversibleChange: requiredText(volume.irreversibleChange, 500, 10, "serial_architecture_volume_change_invalid"),
      nextVolumeBridge: requiredText(volume.nextVolumeBridge, 500, 10, "serial_architecture_volume_bridge_invalid"),
      conflictSourceKeys: volumeConflictKeys,
      characterMilestoneIds: volumeMilestoneIds,
      protectedRevealKeys
    };
  });
  if ([...conflictKeys].some((key) => !normalizedVolumes.some((volume) => volume.conflictSourceKeys.includes(key)))) {
    throw new Error("serial_architecture_conflict_unused");
  }
  for (const arc of characterArcs) {
    for (const milestone of arc.milestones) {
      if (!normalizedVolumes[milestone.volumeNo - 1].characterMilestoneIds.includes(milestone.id)) {
        throw new Error("serial_architecture_milestone_unlinked");
      }
    }
  }

  const disclosureSource = object(source.prologueDisclosure);
  const mustShow = requiredList(disclosureSource.mustShow, { min: 3, max: 8, itemMax: 400 }, "serial_architecture_prologue_must_show_invalid");
  const resolvedNow = requiredList(disclosureSource.resolvedNow, { min: 1, max: 3, itemMax: 400 }, "serial_architecture_prologue_resolved_invalid");
  const openQuestions = requiredList(disclosureSource.openQuestions, { min: 1, max: 3, itemMax: 400 }, "serial_architecture_prologue_questions_invalid");
  const mayHintRevealKeys = stringList(disclosureSource.mayHintRevealKeys, { max: 6, itemMax: 80 });
  const mustNotAnswerRevealKeys = stringList(disclosureSource.mustNotAnswerRevealKeys, { max: 24, itemMax: 80 });
  const laterRevealKeys = longReveals.filter((item) => item.payoffVolume > 1).map((item) => item.key);
  if ((plan.totalVolumes > 1 && !mayHintRevealKeys.length)
    || mayHintRevealKeys.some((key) => !longRevealKeys.has(key))
    || mayHintRevealKeys.some((key) => longReveals.find((item) => item.key === key)?.seedVolume !== 0)
    || mustNotAnswerRevealKeys.some((key) => !longRevealKeys.has(key))
    || laterRevealKeys.some((key) => !mustNotAnswerRevealKeys.includes(key))
    || mayHintRevealKeys.some((key) => !mustNotAnswerRevealKeys.includes(key))) {
    throw new Error("serial_architecture_prologue_reveal_boundary_invalid");
  }
  const coreRevealBudgetPercent = integer(disclosureSource.coreRevealBudgetPercent, 5, 25, null);
  if (coreRevealBudgetPercent === null) throw new Error("serial_architecture_prologue_budget_invalid");

  return {
    schemaVersion: "2026-08-03-v1",
    plannedVolumeCount: plan.totalVolumes,
    plannedMainEpisodeCount: plan.totalMainEpisodes,
    centralTheme: requiredText(source.centralTheme, 600, 20, "serial_architecture_theme_invalid"),
    seriesQuestion: requiredText(source.seriesQuestion, 600, 20, "serial_architecture_question_invalid"),
    endingBoundary: requiredText(source.endingBoundary, 1_000, 30, "serial_architecture_ending_invalid"),
    endingCost: requiredText(source.endingCost, 600, 20, "serial_architecture_ending_cost_invalid"),
    renewableConflictSources: conflictSources,
    renewableConflictCount: conflictSources.length,
    characterArcs,
    characterArcCount: characterArcs.length,
    volumePlan: normalizedVolumes,
    longReveals,
    longRevealCount: longReveals.length,
    lateRevealCount: longReveals.filter((item) => item.payoffVolume > Math.ceil(plan.totalVolumes / 2)).length,
    prologueDisclosure: {
      dramaticFunction: requiredText(disclosureSource.dramaticFunction, 500, 20, "serial_architecture_prologue_function_invalid"),
      mustShow,
      mayHintRevealKeys,
      mustNotAnswerRevealKeys,
      resolvedNow,
      openQuestions,
      coreRevealBudgetPercent
    },
    expansionRules: requiredList(source.expansionRules, { min: 4, max: 10, itemMax: 400 }, "serial_architecture_expansion_rules_invalid")
  };
}

function normalizeArchitectureReferences(value, arcScope, architecture) {
  const source = object(value);
  const hasArchitecture = Boolean(architecture.schemaVersion)
    && array(architecture.volumePlan).length > 0;
  if (!arcScope.volumeNo || !hasArchitecture) {
    return {
      volumeNo: Number(arcScope.volumeNo) || integer(source.volumeNo, 1, 30, null),
      conflictSourceKeys: stringList(source.conflictSourceKeys, { max: 6, itemMax: 80 }),
      characterMilestoneIds: stringList(source.characterMilestoneIds, { max: 12, itemMax: 80 }),
      longRevealKeys: stringList(source.longRevealKeys, { max: 12, itemMax: 80 })
    };
  }
  const volumeNo = integer(source.volumeNo, 1, Number(architecture.plannedVolumeCount || 30), null);
  const volume = array(architecture.volumePlan).find((item) => Number(item.volumeNo) === Number(arcScope.volumeNo));
  if (!volume || volumeNo !== Number(arcScope.volumeNo)) throw new Error("serial_arc_architecture_volume_invalid");
  const conflictSourceKeys = requiredList(source.conflictSourceKeys, { min: 1, max: 6, itemMax: 80 }, "serial_arc_architecture_conflicts_invalid");
  const characterMilestoneIds = requiredList(source.characterMilestoneIds, { min: 1, max: 12, itemMax: 80 }, "serial_arc_architecture_milestones_invalid");
  const longRevealKeys = stringList(source.longRevealKeys, { max: 12, itemMax: 80 });
  const validLongRevealKeys = new Set(array(architecture.longReveals).map((item) => item.key));
  if (conflictSourceKeys.some((key) => !array(volume.conflictSourceKeys).includes(key))
    || characterMilestoneIds.some((key) => !array(volume.characterMilestoneIds).includes(key))
    || longRevealKeys.some((key) => !validLongRevealKeys.has(key))) {
    throw new Error("serial_arc_architecture_references_invalid");
  }
  return { volumeNo, conflictSourceKeys, characterMilestoneIds, longRevealKeys };
}

function normalizePrologueDisclosurePlan(_value, episodeNo, architectureValue) {
  const emptyPlan = { mustShow: [], mayHintRevealKeys: [], mustNotAnswerRevealKeys: [], resolvedNow: [], openQuestions: [] };
  if (Number(episodeNo) !== 1) return emptyPlan;
  const architecture = object(architectureValue);
  const expected = object(architecture.prologueDisclosure);
  if (!array(expected.mustShow).length) return emptyPlan;
  // Disclosure boundaries are owned by the bible, never by a model's echoed copy.
  return {
    mustShow: array(expected.mustShow),
    mayHintRevealKeys: array(expected.mayHintRevealKeys),
    mustNotAnswerRevealKeys: array(expected.mustNotAnswerRevealKeys),
    resolvedNow: array(expected.resolvedNow),
    openQuestions: array(expected.openQuestions)
  };
}

function hasDuplicateKeys(items) {
  const keys = items.map((item) => item.key || item.id);
  return new Set(keys).size !== keys.length;
}

function normalizeNarrativePlan(value) {
  const source = object(value);
  return {
    arcShape: requiredText(source.arcShape, 300, 10, "serial_arc_shape_invalid"),
    tensionEngine: requiredText(source.tensionEngine, 300, 10, "serial_arc_tension_invalid"),
    openingRotation: requiredList(source.openingRotation, { min: 3, max: 7, itemMax: 120 }, "serial_arc_opening_rotation_invalid"),
    techniqueRotationRules: requiredList(source.techniqueRotationRules, { min: 3, max: 8, itemMax: 240 }, "serial_arc_technique_rotation_invalid"),
    climaxMethod: requiredText(source.climaxMethod, 300, 10, "serial_arc_climax_invalid"),
    avoidPatterns: requiredList(source.avoidPatterns, { min: 3, max: 8, itemMax: 200 }, "serial_arc_avoid_patterns_invalid")
  };
}

function normalizeTechniquePlan(value) {
  const source = object(value);
  return {
    openingMode: requiredText(source.openingMode, 120, 2, "serial_technique_opening_invalid"),
    viewpointStrategy: requiredText(source.viewpointStrategy, 200, 5, "serial_technique_viewpoint_invalid"),
    primaryTechnique: requiredText(source.primaryTechnique, 160, 2, "serial_technique_primary_invalid"),
    tensionMethod: requiredText(source.tensionMethod, 200, 5, "serial_technique_tension_invalid"),
    hookType: requiredText(source.hookType, 120, 2, "serial_technique_hook_invalid"),
    reason: requiredText(source.reason, 400, 10, "serial_technique_reason_invalid"),
    readerOrientation: normalizeReaderOrientation(source.readerOrientation),
    readerRewardPlan: normalizeReaderRewardPlan(source.readerRewardPlan)
  };
}

function normalizeReaderOrientation(value) {
  const source = object(value);
  const newTerms = array(source.newTerms).slice(0, 3).map((item) => {
    const term = object(item);
    return {
      term: requiredText(term.term, 80, 1, "serial_reader_orientation_term_invalid"),
      plainMeaning: requiredText(term.plainMeaning, 240, 3, "serial_reader_orientation_term_meaning_invalid"),
      demonstration: requiredText(term.demonstration, 300, 5, "serial_reader_orientation_term_demonstration_invalid")
    };
  });
  return {
    viewpoint: requiredText(source.viewpoint, 100, 1, "serial_reader_orientation_viewpoint_invalid"),
    ordinaryBaseline: requiredText(source.ordinaryBaseline, 400, 10, "serial_reader_orientation_baseline_invalid"),
    immediateGoal: requiredText(source.immediateGoal, 300, 5, "serial_reader_orientation_goal_invalid"),
    knownContext: requiredText(source.knownContext, 500, 10, "serial_reader_orientation_context_invalid"),
    firstChange: requiredText(source.firstChange, 400, 10, "serial_reader_orientation_change_invalid"),
    stakes: requiredText(source.stakes, 400, 10, "serial_reader_orientation_stakes_invalid"),
    firstSceneQuestion: requiredText(source.firstSceneQuestion, 300, 5, "serial_reader_orientation_question_invalid"),
    newTerms
  };
}

function normalizeReaderRewardPlan(value) {
  const source = object(value);
  const relationshipBefore = requiredText(source.relationshipBefore, 300, 10, "serial_episode_reward_relationship_before_invalid");
  const relationshipAfter = requiredText(source.relationshipAfter, 300, 10, "serial_episode_reward_relationship_after_invalid");
  if (relationshipBefore === relationshipAfter) throw new Error("serial_episode_reward_relationship_unchanged");
  return {
    personalWant: requiredText(source.personalWant, 240, 10, "serial_episode_reward_want_invalid"),
    personalStake: requiredText(source.personalStake, 300, 10, "serial_episode_reward_stake_invalid"),
    familiarGenreReward: requiredText(source.familiarGenreReward, 240, 10, "serial_episode_reward_genre_invalid"),
    concretePayoffs: requiredList(source.concretePayoffs, { min: 2, max: 3, itemMax: 240 }, "serial_episode_reward_payoffs_invalid"),
    relationshipBefore,
    relationshipAfter,
    ruleFreeEpisodeQuestion: requiredText(source.ruleFreeEpisodeQuestion, 240, 10, "serial_episode_reward_question_invalid")
  };
}

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function array(value) {
  return Array.isArray(value) ? value : [];
}

function text(value, max, { preserveNewlines = false } = {}) {
  const source = String(value ?? "").normalize("NFC").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/gu, "");
  const normalized = preserveNewlines
    ? source.replace(/\r\n?/gu, "\n").replace(/[ \t]+\n/gu, "\n").trim()
    : source.replace(/\s+/gu, " ").trim();
  return [...normalized].slice(0, max).join("");
}

function requiredText(value, max, min, error, options) {
  const normalized = text(value, max, options);
  if ([...normalized].length < min) throw new Error(error);
  return normalized;
}

function stringList(value, { max, itemMax }) {
  return [...new Set(array(value).map((item) => text(item, itemMax)).filter(Boolean))].slice(0, max);
}

function requiredList(value, limits, error) {
  const normalized = stringList(value, limits);
  if (normalized.length < limits.min) throw new Error(error);
  return normalized;
}

function integer(value, min, max, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function requiredScore(value, error) {
  const score = integer(value, 0, 100, null);
  if (score === null) throw new Error(error);
  return score;
}

function requiredBoolean(value, error) {
  if (typeof value !== "boolean") throw new Error(error);
  return value;
}

function requiredEnum(value, allowed, error) {
  if (!allowed.includes(value)) throw new Error(error);
  return value;
}

function fieldError(field, code) {
  return { field, code };
}

function issue(code, message, evidence = []) {
  return { code, message, evidence };
}
