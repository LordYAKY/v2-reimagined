export type SitePhaseSetting = 'auto' | 'predebut' | 'live';
export type SiteMode = 'solo' | 'duo' | 'agency';
export type AffiliationType = 'independent' | 'agency';
export type MaterialTheme = 'obsidian-gold' | 'ivory-porcelain' | 'crimson-lacquer';
export type RevealPhase = 'always' | 'live';
export type ExpressionCategory = 'auto' | 'face' | 'eyes' | 'outfit' | 'hidden';

export interface ExpressionOverride {
  id: string;
  label: string;
  category?: ExpressionCategory;
  file?: string;
}

export interface CustomColorPalette {
  obsidian?: string;
  porcelain?: string;
  gold?: string;
  cinnabar?: string;
  wisteria?: string;
}

export interface VoiceCue {
  id: string;
  label: string;
  audioUrl?: string;
}

export interface TalentSpec {
  label: string;
  value: string;
  revealPhase?: RevealPhase;
  featured?: boolean;
}

export interface TalentTrait {
  label: string;
  value: string;
  revealPhase?: RevealPhase;
}

export interface ScheduleItem {
  day: string;
  utcHour: number;
  utcMinute: number;
  show: string;
}

export interface ManifestExpressionEntry {
  id?: string;
  name?: string;
  Name?: string;
  file?: string;
  File?: string;
}

export interface ManifestModelEntry {
  id?: string;
  name?: string;
  folder?: string;
  modelUrl?: string;
  model3Url?: string;
  pakUrl?: string;
  mobilePakUrl?: string;
  iconUrl?: string;
  expressions?: Array<string | ManifestExpressionEntry>;
}

export interface TalentProfile {
  id: string;
  folderMatch?: string;
  modelUrl: string;
  pakUrl?: string;
  mobilePakUrl?: string;
  iconUrl: string;
  firstName: string;
  lastName: string;
  nativeFirst: string;
  nativeLast: string;
  unitTitle: string;
  debutTimestamp?: string;
  accentA: string;
  accentB: string;
  shortBio?: string;
  bio: string[];
  specs: TalentSpec[];
  traits: TalentTrait[];
  hashtags: Array<{ label: string; tag: string }>;
  predebutLine: string;
  media: {
    videoTitle: string;
    liveVideoTitle?: string;
    youtubeId: string;
    videoUrl: string;
    voiceCues: VoiceCue[];
  };
  expressions: ExpressionOverride[];
  initParams?: Record<string, number>;
  schedule: ScheduleItem[];
  credits: Array<{ role: string; creator: string }>;
  links: Array<{ id: string; label: string; url: string; description?: string }>;
}

export interface DuoConfig {
  partnerIds: [string, string];
  unitFirst: string;
  unitLast: string;
  nativeFirst: string;
  nativeLast: string;
  unitTitle: string;
  debutTimestamp?: string;
  accentA: string;
  accentB: string;
  bio: string[];
  specs: TalentSpec[];
  traits: TalentTrait[];
  hashtags: Array<{ label: string; tag: string }>;
  predebutLine: string;
  media: {
    videoTitle: string;
    liveVideoTitle?: string;
    youtubeId: string;
    videoUrl: string;
    voiceCues: VoiceCue[];
  };
  schedule: ScheduleItem[];
  links: Array<{ id: string; label: string; url: string; description?: string }>;
}

export interface AgencyNewsGalleryItem {
  url: string;
  caption?: string;
}

export interface AgencyNewsItem {
  id?: string;
  date: string;
  category: string;
  headline: string;
  summary?: string;
  body?: string | string[];
  images?: Array<string | AgencyNewsGalleryItem>;
  imageUrl?: string;
  galleryPosition?: 'right' | 'left' | 'top';
  mobileGalleryPosition?: 'top' | 'bottom';
  ctaLabel?: string;
  url?: string;
  allowReactions?: boolean;
  seedReactions?: Record<string, number>;
}

export interface AgencyPillar {
  label: string;
  value: string;
  color?: string;
}

export interface AgencyInquiry {
  title: string;
  body: string;
  contact?: string;
  url?: string;
}

export type MobileQualityPreset = 'auto' | 'high' | 'balanced' | 'saver';

export interface MobileSettings {
  quality?: MobileQualityPreset;
  expressionZoom?: boolean;
  modelScale?: number;
  modelOffsetY?: number;
  deckSize?: 'standard' | 'compact';
  duoFastLoad?: boolean;
}

export interface SiteConfig {
  mode: SiteMode;
  showModePreviewToggle: boolean;
  phase: SitePhaseSetting;
  showPhasePreviewToggle: boolean;
  debutTimestamp: string;
  materialTheme: MaterialTheme;
  customColors?: CustomColorPalette;
  mobile?: MobileSettings;
  creator: {
    showCreatorNotch?: boolean;
    creditPrefix: string;
    nameFirst: string;
    nameLast: string;
    commissionKicker: string;
    commissionLabel: string;
    commissionUrl: string;
    portfolioUrl: string;
  };
  talent: {
    firstName: string;
    lastName: string;
    nativeFirst: string;
    nativeLast: string;
    introLabel: string;
    affiliation: {
      type: AffiliationType;
      independentTitle: string;
      predebutTitle: string;
      agencyName: string;
      unitName: string;
    };
    bio: string[];
    specs: TalentSpec[];
    traits: TalentTrait[];
    hashtags: Array<{ label: string; tag: string }>;
    predebutLine: string;
  };
  duo: DuoConfig;
  agency: {
    name: string;
    unit: string;
    introSubtitle: string;
    overviewHeading?: string;
    introSummary: string[];
    pillars?: AgencyPillar[];
    overviewSpecs: TalentSpec[];
    news: AgencyNewsItem[];
    auditionTitle: string;
    auditionBody: string;
    auditionRoles?: string;
    auditionCtaLabel?: string;
    auditionUrl?: string;
    inquiries?: AgencyInquiry[];
    media: {
      videoTitle: string;
      liveVideoTitle?: string;
      youtubeId: string;
      videoUrl: string;
    };
    officialLinks: Array<{ id: string; label: string; url: string; description?: string }>;
    ambientArtEchoes?: boolean;
    ambientArtImages?: string[];
    hiddenModelIds?: string[];
    /** Optional 2nd orbital picker arc on the left (slots 7–12). Default false (main 6 on right); auto-enabled when >6 talents exist. */
    showSecondArc?: boolean;
    talents: TalentProfile[];
  };
  media: {
    videoTitle: string;
    liveVideoTitle?: string;
    youtubeId: string;
    videoUrl: string;
    voiceCues: VoiceCue[];
  };
  expressions: ExpressionOverride[];
  initParams?: Record<string, number>;
  schedule: ScheduleItem[];
  credits: Array<{ role: string; creator: string }>;
  links: Array<{ id: string; label: string; url: string; description?: string }>;
}

const EXACT_EXPRESSION_LABELS: Record<string, string> = {
  // Zombie model
  talisman: 'TALISMAN',
  hat: 'HAT',
  clothe: 'ROBE',
  clothes: 'ROBE',
  heart: 'HEART',
  kirakira: 'SPARKLE',
  tears: 'TEARS',
  black: 'DARK EYES',
  red: 'CRIMSON EYES',
  blush: 'BLUSH',
  angry: 'ANGRY',
  sad: 'SAD',
  shock: 'SHOCK',
  star: 'STAR EYES',
  sweat: 'SWEAT',
  // Witch (魔女) pinyin abbreviations
  cw: 'FAMILIAR',
  fz: 'MANTLE',
  h: 'SHADOW',
  hdj: 'RIBBON',
  ku: 'TEARS',
  mz: 'WITCH HAT',
  sq: 'ANGRY',
  x: 'SMILE',
  xx: 'STAR EYES',
  yj: 'GLASSES',
  zs1: 'CHARM I',
  zs2: 'CHARM II',
  // IceGirl Chinese expression names
  '\u2190歪嘴': 'SMIRK LEFT',
  '歪嘴\u2192': 'SMIRK RIGHT',
  '歪嘴': 'SMIRK',
  '脸红': 'BLUSH',
  '红脸': 'BLUSH',
  '害羞': 'SHY BLUSH',
  '脸黑': 'SHADOW',
  '黑脸': 'SHADOW',
  '黑化': 'ECLIPSE EYES',
  '生气': 'ANGRY',
  '哭': 'TEARS',
  '哭哭': 'TEARS',
  '流泪': 'TEARS',
  '眼泪': 'TEARS',
  '爱心': 'HEART EYES',
  '爱心眼': 'HEART EYES',
  '桃心': 'HEART EYES',
  '星星': 'STAR EYES',
  '星星眼': 'STAR EYES',
  '高光': 'EYE SHINE',
  '无高光': 'HOLLOW EYES',
  '去高光': 'HOLLOW EYES',
  '白眼': 'DISDAIN',
  '蚊香眼': 'DIZZY EYES',
  '晕': 'DIZZY',
  '吐舌': 'TONGUE',
  '吐舌头': 'TONGUE',
  '鼓嘴': 'POUT',
  '嘟嘴': 'POUT',
  '鼓脸': 'POUT',
  '微笑': 'SMILE',
  '笑': 'SMILE',
  '开心': 'HAPPY',
  '惊讶': 'SURPRISE',
  '震惊': 'SHOCK',
  '委屈': 'UPSET',
  '难过': 'SAD',
  '无语': 'DEADPAN',
  '汗': 'SWEAT',
  '流汗': 'SWEAT',
  '问号': 'PUZZLED',
  '眼镜': 'GLASSES',
  '墨镜': 'SHADES',
  '外套': 'COAT',
  '脱外套': 'NO COAT',
  '帽子': 'HAT',
  '发饰': 'HAIRPIN',
  '头饰': 'CROWN',
  '手套': 'GLOVES',
  '围巾': 'SCARF',
  '冰晶': 'FROST AURA',
  '雪花': 'SNOWFLAKE',
  '闭眼': 'CLOSED EYES',
  '眯眼': 'SQUINT',
  'wink': 'WINK',
  '眨眼': 'WINK'
};

const CJK_TOKEN_RULES: Array<[RegExp, string]> = [
  [/歪嘴/, 'SMIRK'],
  [/星星|星眼/, 'STAR EYES'],
  [/爱心|桃心/, 'HEART EYES'],
  [/蚊香|晕/, 'DIZZY EYES'],
  [/高光|死鱼|无神/, 'HOLLOW EYES'],
  [/白眼|嫌弃/, 'DISDAIN'],
  [/闭眼|眯眼/, 'CLOSED EYES'],
  [/眨眼/, 'WINK'],
  [/脸红|红脸|害羞/, 'BLUSH'],
  [/脸黑|黑脸|黑化|阴沉/, 'SHADOW'],
  [/哭|泪/, 'TEARS'],
  [/生气|发怒|怒/, 'ANGRY'],
  [/惊讶|震惊|惊/, 'SHOCK'],
  [/委屈|伤心|难过/, 'SAD'],
  [/无语|呆/, 'DEADPAN'],
  [/微笑|开心|笑/, 'SMILE'],
  [/鼓嘴|嘟嘴|鼓脸/, 'POUT'],
  [/吐舌|舌/, 'TONGUE'],
  [/汗/, 'SWEAT'],
  [/问号/, 'PUZZLED'],
  [/眼镜|墨镜/, 'GLASSES'],
  [/外套|衣服|大衣|披风/, 'COAT'],
  [/帽子|帽/, 'HAT'],
  [/发饰|头饰|发卡|王冠/, 'HEADPIECE'],
  [/蝴蝶结|丝带/, 'RIBBON'],
  [/冰|雪|霜/, 'FROST'],
  [/耳/, 'EARS'],
  [/翅/, 'WINGS'],
  [/手|比心/, 'GESTURE'],
  [/眼/, 'EYES']
];

export function encodeAssetPath(rawPath: string): string {
  if (!rawPath) return '';
  if (/^https?:\/\//i.test(rawPath)) return rawPath;
  const suffixIdx = rawPath.search(/[?#]/);
  const pathPart = suffixIdx >= 0 ? rawPath.slice(0, suffixIdx) : rawPath;
  const suffixPart = suffixIdx >= 0 ? rawPath.slice(suffixIdx) : '';
  const leadingSlash = pathPart.startsWith('/');
  const encoded = pathPart
    .split('/')
    .filter((seg, idx) => !(idx === 0 && seg === ''))
    .map((seg) => {
      try {
        return encodeURIComponent(decodeURIComponent(seg));
      } catch {
        return encodeURIComponent(seg);
      }
    })
    .join('/');
  return `${leadingSlash ? `/${encoded}` : encoded}${suffixPart}`;
}

export function resolveCleanExpressionLabel(
  rawId: string,
  overrides?: Array<{ id: string; label: string }>,
  fallbackIndex = 0
): string {
  const trimmed = rawId.replace(/\.exp3\.json$/i, '').trim();
  const lower = trimmed.toLowerCase();

  if (overrides) {
    const matched = overrides.find((o) => o.id.toLowerCase() === lower);
    if (matched && matched.label && matched.label.trim().length > 0) {
      return matched.label.trim().toUpperCase();
    }
  }

  if (EXACT_EXPRESSION_LABELS[trimmed]) return EXACT_EXPRESSION_LABELS[trimmed];
  if (EXACT_EXPRESSION_LABELS[lower]) return EXACT_EXPRESSION_LABELS[lower];

  const hasLeftArrow = trimmed.includes('\u2190');
  const hasRightArrow = trimmed.includes('\u2192');
  const stripped = trimmed
    .replace(/[\u2190\u2192\u2197\u00b7]/g, '')
    .replace(/\/\//g, ' ')
    .replace(/[_-]+/g, ' ')
    .trim();

  for (const [pattern, label] of CJK_TOKEN_RULES) {
    if (pattern.test(stripped)) {
      if (hasLeftArrow) return `${label} LEFT`;
      if (hasRightArrow) return `${label} RIGHT`;
      const numMatch = stripped.match(/(\d+)/);
      return numMatch ? `${label} ${numMatch[1]}` : label;
    }
  }

  const asciiOnly = stripped.replace(/[^\x20-\x7E]/g, '').trim();
  if (asciiOnly.length > 0) {
    const clean = asciiOnly.toUpperCase();
    if (hasLeftArrow) return `${clean} LEFT`;
    if (hasRightArrow) return `${clean} RIGHT`;
    return clean;
  }

  const alphaCode = String.fromCharCode(65 + (fallbackIndex % 26));
  return `FORM ${alphaCode}`;
}

export const SITE_CONFIG: SiteConfig = {
  mode: 'solo',
  showModePreviewToggle: true,
  phase: 'live',
  showPhasePreviewToggle: true,
  debutTimestamp: '2026-12-20T13:00:00Z',
  materialTheme: 'obsidian-gold',
  customColors: {
    obsidian: '#07070a',
    porcelain: '#f2f0ec',
    gold: '#c8c4d4',
    cinnabar: '#c43a3e',
    wisteria: '#7b829e'
  },
  mobile: {
    quality: 'auto',
    expressionZoom: true,
    modelScale: 1.0,
    modelOffsetY: 0,
    deckSize: 'standard',
    duoFastLoad: true
  },
  creator: {
    showCreatorNotch: true,
    creditPrefix: 'CONCEPT BY',
    nameFirst: 'YAKI',
    nameLast: 'FUYUMI',
    commissionKicker: '',
    commissionLabel: 'COMMISSION ON CONTRA',
    commissionUrl: 'https://contra.com/yakifuyumi/services?r=yakifuyumi',
    portfolioUrl: 'https://contra.com/yakifuyumi/services?r=yakifuyumi'
  },

  talent: {
    firstName: 'LING',
    lastName: 'SHI',
    nativeFirst: '霊',
    nativeLast: '詩',
    introLabel: 'OFFICIAL TALENT PROFILE',
    affiliation: {
      type: 'independent',
      independentTitle: 'INDEPENDENT TALENT',
      predebutTitle: 'DEBUTANT  PRE-DEBUT',
      agencyName: 'LUNARIS PRODUCTION',
      unitName: 'FIRST GENERATION'
    },
    bio: [
      'Awakened midnight spirit from an ancient sealed shrine.',
      'Story-driven horror nights, variety chats, and acoustic karaoke.'
    ],
    specs: [
      { label: 'DEBUT DATE', value: 'OCTOBER 31', revealPhase: 'always' },
      { label: 'SPECIES', value: 'JIANGSHI', revealPhase: 'always', featured: true },
      { label: 'OSHI MARK', value: '符', revealPhase: 'always', featured: true },
      { label: 'LANGUAGES', value: 'ENGLISH, JAPANESE', revealPhase: 'always' },
      { label: 'BIRTHDAY', value: 'OCTOBER 31', revealPhase: 'live' },
      { label: 'HEIGHT', value: '154 CM', revealPhase: 'live' },
      { label: 'STREAM FOCUS', value: 'HORROR, VOCAL', revealPhase: 'live' },
      { label: 'FAN NAME', value: 'LANTERNS', revealPhase: 'live' },
      { label: 'CHARACTER DESIGN', value: 'OFFICIAL STUDIO', revealPhase: 'always' },
      { label: 'LIVE2D RIG', value: 'OFFICIAL STUDIO', revealPhase: 'always' }
    ],
    traits: [
      { label: 'LIKES', value: 'Oolong tea, rainy midnights, retro horror, singing', revealPhase: 'live' },
      { label: 'DISLIKES', value: 'Direct sunlight, garlic, waking up early', revealPhase: 'live' },
      { label: 'FAN GUIDELINES', value: 'Fan art and stream clips welcome using the official tags', revealPhase: 'always' }
    ],
    hashtags: [
      { label: 'GENERAL', tag: '#LingShi' },
      { label: 'LIVE STREAM', tag: '#LingShiLive' },
      { label: 'FAN ART', tag: '#LingShiArt' },
      { label: 'CLIPS', tag: '#LingShiClips' }
    ],
    predebutLine: 'SEALED UNTIL DEBUT'
  },

  duo: {
    partnerIds: ['ling-shi', 'yuki-mori'],
    unitFirst: 'SOLSTICE',
    unitLast: 'DUET',
    nativeFirst: '双',
    nativeLast: '月',
    unitTitle: 'OFFICIAL DUO',
    debutTimestamp: '2026-12-20T13:00:00Z',
    accentA: '#c8c4d4',
    accentB: '#7b829e',
    bio: [
      'Shrine spirit Ling Shi and frost archivist Yuki Mori broadcasting together.',
      'Co-op horror gauntlets, twin karaoke sessions, and midnight lore nights.'
    ],
    specs: [
      { label: 'UNIT DEBUT', value: 'NOVEMBER 02', revealPhase: 'always' },
      { label: 'UNIT TYPE', value: 'DUO UNIT', revealPhase: 'always', featured: true },
      { label: 'UNIT MARK', value: '符氷', revealPhase: 'always', featured: true },
      { label: 'MEMBERS', value: 'LING SHI, YUKI MORI', revealPhase: 'always' },
      { label: 'LANGUAGES', value: 'ENGLISH, JAPANESE', revealPhase: 'always' },
      { label: 'STREAM FOCUS', value: 'CO-OP, VOCAL DUETS', revealPhase: 'live' },
      { label: 'FAN NAME', value: 'ECLIPSE', revealPhase: 'live' },
      { label: 'COLLAB NIGHTS', value: 'FRI AND SAT', revealPhase: 'live' },
      { label: 'UNIT ARTWORK', value: 'OFFICIAL STUDIO', revealPhase: 'always' },
      { label: 'LIVE2D RIG', value: 'OFFICIAL STUDIO', revealPhase: 'always' }
    ],
    traits: [
      { label: 'DUET SIGNATURE', value: 'Harmonic acoustic covers and chaotic co-op horror runs', revealPhase: 'live' },
      { label: 'SHARED RITUAL', value: 'Midnight oolong tea and winter soundtrack listening rooms', revealPhase: 'live' },
      { label: 'FAN GUIDELINES', value: 'Pair illustrations and duet clips welcome under #SolsticeDuet', revealPhase: 'always' }
    ],
    hashtags: [
      { label: 'UNIT GENERAL', tag: '#SolsticeDuet' },
      { label: 'DUO LIVE', tag: '#SolsticeLive' },
      { label: 'PAIR ART', tag: '#SolsticeArt' },
      { label: 'CLIPS', tag: '#SolsticeClips' }
    ],
    predebutLine: 'TWIN SEALS UNLOCK AT DEBUT',
    media: {
      videoTitle: 'DUO DEBUT TEASER',
      liveVideoTitle: 'SOLSTICE DUET PV',
      youtubeId: '',
      videoUrl: '',
      voiceCues: [
        { id: 'duo-greet', label: 'TWIN GREETING', audioUrl: '' },
        { id: 'duo-banter', label: 'BANTER', audioUrl: '' },
        { id: 'duo-chorus', label: 'CHORUS', audioUrl: '' }
      ]
    },
    schedule: [
      { day: 'TUE', utcHour: 13, utcMinute: 0, show: 'LING SOLO HORROR' },
      { day: 'WED', utcHour: 14, utcMinute: 0, show: 'YUKI FROST ARCHIVE' },
      { day: 'FRI', utcHour: 13, utcMinute: 30, show: 'TWIN CO-OP SANCTUARY' },
      { day: 'SUN', utcHour: 12, utcMinute: 0, show: 'ACOUSTIC DUET NIGHT' }
    ],
    links: [
      { id: 'youtube', label: 'YOUTUBE', url: 'https://youtube.com' },
      { id: 'twitch', label: 'TWITCH', url: 'https://twitch.tv' },
      { id: 'bilibili', label: 'BILIBILI', url: 'https://bilibili.com' },
      { id: 'x', label: 'X', url: 'https://x.com' },
      { id: 'discord', label: 'DISCORD', url: 'https://discord.com' },
      { id: 'marshmallow', label: 'MARSHMALLOW', url: 'https://marshmallow-qa.com' },
      { id: 'fanbox', label: 'FANBOX', url: 'https://fanbox.cc' },
      { id: 'booth', label: 'BOOTH', url: 'https://booth.pm' }
    ]
  },

  agency: {
    name: 'V:UNIT',
    unit: 'FIRST GENERATION',
    introSubtitle: 'OFFICIAL VTUBER AGENCY',
    overviewHeading: 'ABOUT V:UNIT',
    introSummary: [
      'V:UNIT is an independent VTuber talent agency producing live broadcasts, original music, and events for international audiences.',
      'We handle character production, management, and studio support so our talents can focus on streaming and creative work.'
    ],
    pillars: [
      { label: 'MANAGEMENT', value: 'FULL TALENT SUPPORT AND SCHEDULING', color: '#6ca8ff' },
      { label: 'MUSIC', value: 'ORIGINAL SINGLES, COVERS, AND LIVE SETS', color: '#e874bc' },
      { label: 'EVENTS', value: 'GLOBAL STREAMS AND OFFICIAL MERCHANDISE', color: '#f0b85c' }
    ],
    overviewSpecs: [
      { label: 'FOUNDED', value: '2026', revealPhase: 'always' },
      { label: 'ROSTER', value: 'FIRST GENERATION', revealPhase: 'always', featured: true },
      { label: 'TALENTS', value: '4 ACTIVE', revealPhase: 'always', featured: true },
      { label: 'LANGUAGES', value: 'EN, JP, CN', revealPhase: 'always' },
      { label: 'HEADQUARTERS', value: 'TOKYO / REMOTE', revealPhase: 'always' },
      { label: 'AUDITIONS', value: 'OPEN FOR GEN II', revealPhase: 'always' }
    ],
    news: [
      {
        id: 'gen1-roster',
        date: 'NOV 19',
        category: 'NEWS',
        headline: 'FIRST GENERATION OFFICIAL ROSTER ANNOUNCED',
        galleryPosition: 'right',
        body: [
          'V:UNIT is proud to unveil the full First Generation lineup, bringing together four distinct voices across music, variety gaming, and late-night community broadcasts.',
          'Each talent profile is now live with interactive Live2D expressions, voice cues, and weekly broadcast schedules.'
        ],
        images: [
          { url: '/Zombie/icon.webp', caption: 'Ling Shi — First Generation' },
          { url: '/Narielle/icon.webp', caption: 'Poko Kurosawa — First Generation' },
          { url: '/IceGIrl Live2D/icon.webp', caption: 'Mizore Shirayuki — First Generation' }
        ],
        allowReactions: true
      },
      {
        id: 'debut-single',
        date: 'NOV 12',
        category: 'MUSIC',
        headline: 'DEBUT GROUP SINGLE NOW IN PRODUCTION',
        galleryPosition: 'right',
        body: [
          'Recording sessions for our first agency-wide original single are officially underway in collaboration with our Tokyo and remote production partners.',
          'Preview clips and release dates will premiere right here on Broadcast alongside the full music video.'
        ],
        images: [
          { url: '/魔女/icon.webp', caption: 'Shizuku Hoshimi — Studio Session Visual' },
          { url: '/ariu/icon.webp', caption: 'Yumi Aikawa — Vocal Preview' }
        ],
        allowReactions: true
      },
      {
        id: 'gen2-auditions',
        date: 'NOV 04',
        category: 'AUDITION',
        headline: 'SECOND GENERATION APPLICATIONS OPEN',
        galleryPosition: 'right',
        body: [
          'Applications for V:UNIT Second Generation are now open to streamers, vocalists, and bilingual entertainers worldwide.',
          'We provide full Live2D model production, art direction, music support, and scheduling so talents can focus on creating.'
        ],
        images: [
          { url: '/IceGIrl Live2D/icon.webp', caption: 'V:UNIT Talent Production Showcase' },
          { url: '/Zombie/icon.webp', caption: 'Live2D Rigging & Character Support' }
        ],
        allowReactions: true
      }
    ],
    auditionTitle: 'SECOND GENERATION AUDITIONS',
    auditionBody: 'Applications are open for streamers, singers, and entertainers fluent in English or Japanese. Prior streaming experience is welcome.',
    auditionRoles: 'STREAMERS  /  VOCALISTS  /  BILINGUAL TALENT',
    auditionCtaLabel: 'SUBMIT APPLICATION',
    auditionUrl: 'mailto:auditions@v-unit.jp',
    inquiries: [
      {
        title: 'BUSINESS AND SPONSORSHIPS',
        body: 'For brand partnerships, event appearances, and commercial licensing.',
        contact: 'business@v-unit.jp',
        url: 'mailto:business@v-unit.jp'
      },
      {
        title: 'TALENT AUDITIONS',
        body: 'Second Generation applications are reviewed on a rolling basis.',
        contact: 'auditions@v-unit.jp',
        url: 'mailto:auditions@v-unit.jp'
      },
      {
        title: 'FAN WORKS AND PRESS',
        body: 'Non-commercial fan art, stream clips, and press coverage are welcome with talent credit.',
        contact: 'press@v-unit.jp',
        url: 'mailto:press@v-unit.jp'
      }
    ],
    media: {
      videoTitle: 'V:UNIT TEASER PV',
      liveVideoTitle: 'V:UNIT OFFICIAL PV',
      youtubeId: '',
      videoUrl: ''
    },
    officialLinks: [
      { id: 'youtube', label: 'OFFICIAL YOUTUBE', url: 'https://youtube.com' },
      { id: 'x', label: 'OFFICIAL X', url: 'https://x.com' },
      { id: 'bilibili', label: 'OFFICIAL BILIBILI', url: 'https://bilibili.com' },
      { id: 'discord', label: 'COMMUNITY DISCORD', url: 'https://discord.com' },
      { id: 'booth', label: 'OFFICIAL STORE', url: 'https://booth.pm' }
    ],
    ambientArtEchoes: true,
    talents: [
      {
        id: 'ling-shi',
        folderMatch: 'zombie',
        modelUrl: '/Zombie/Zombie.model3.json',
        iconUrl: '/Zombie/icon.webp',
        initParams: { watermark: 1 },
        firstName: 'LING',
        lastName: 'SHI',
        nativeFirst: '霊',
        nativeLast: '詩',
        unitTitle: 'LUNARIS PRODUCTION  FIRST GENERATION',
        debutTimestamp: '2026-12-20T13:00:00Z',
        accentA: '#c8c4d4',
        accentB: '#c43a3e',
        shortBio: 'Awakened midnight jiangshi spirit hosting story-driven horror nights and acoustic karaoke.',
        bio: [
          'Awakened midnight spirit from an ancient sealed shrine.',
          'Story-driven horror nights, variety chats, and acoustic karaoke.'
        ],
        specs: [
          { label: 'DEBUT DATE', value: 'OCTOBER 31', revealPhase: 'always' },
          { label: 'SPECIES', value: 'JIANGSHI', revealPhase: 'always', featured: true },
          { label: 'OSHI MARK', value: '符', revealPhase: 'always', featured: true },
          { label: 'LANGUAGES', value: 'ENGLISH, JAPANESE', revealPhase: 'always' },
          { label: 'BIRTHDAY', value: 'OCTOBER 31', revealPhase: 'live' },
          { label: 'HEIGHT', value: '154 CM', revealPhase: 'live' },
          { label: 'STREAM FOCUS', value: 'HORROR, VOCAL', revealPhase: 'live' },
          { label: 'FAN NAME', value: 'LANTERNS', revealPhase: 'live' },
          { label: 'CHARACTER DESIGN', value: 'OFFICIAL STUDIO', revealPhase: 'always' },
          { label: 'LIVE2D RIG', value: 'OFFICIAL STUDIO', revealPhase: 'always' }
        ],
        traits: [
          { label: 'LIKES', value: 'Oolong tea, rainy midnights, retro horror, singing', revealPhase: 'live' },
          { label: 'DISLIKES', value: 'Direct sunlight, garlic, waking up early', revealPhase: 'live' },
          { label: 'FAN GUIDELINES', value: 'Fan art and stream clips welcome using the official tags', revealPhase: 'always' }
        ],
        hashtags: [
          { label: 'GENERAL', tag: '#LingShi' },
          { label: 'LIVE STREAM', tag: '#LingShiLive' },
          { label: 'FAN ART', tag: '#LingShiArt' },
          { label: 'CLIPS', tag: '#LingShiClips' }
        ],
        predebutLine: 'SEALED UNTIL DEBUT',
        media: {
          videoTitle: 'DEBUT TEASER',
          liveVideoTitle: 'ORIGIN PV',
          youtubeId: '',
          videoUrl: '',
          voiceCues: [
            { id: 'greet', label: 'GREETING', audioUrl: '' },
            { id: 'laugh', label: 'LAUGH', audioUrl: '' },
            { id: 'whisper', label: 'WHISPER', audioUrl: '' },
            { id: 'taunt', label: 'TAUNT', audioUrl: '' }
          ]
        },
        expressions: [
          { id: 'talisman', label: 'TALISMAN' },
          { id: 'hat', label: 'HAT' },
          { id: 'clothe', label: 'ROBE' },
          { id: 'heart', label: 'HEART' },
          { id: 'kirakira', label: 'SPARKLE' },
          { id: 'tears', label: 'TEARS' }
        ],
        schedule: [
          { day: 'TUE', utcHour: 13, utcMinute: 0, show: 'LATE NIGHT TALK' },
          { day: 'THU', utcHour: 14, utcMinute: 0, show: 'HORROR SANCTUARY' },
          { day: 'SAT', utcHour: 12, utcMinute: 0, show: 'ACOUSTIC KARAOKE' },
          { day: 'SUN', utcHour: 11, utcMinute: 0, show: 'ART AND VIEWER REVIEW' }
        ],
        credits: [
          { role: 'ARTWORK', creator: 'OFFICIAL STUDIO' },
          { role: 'LIVE2D RIG', creator: 'OFFICIAL STUDIO' }
        ],
        links: [
          { id: 'youtube', label: 'YOUTUBE', url: 'https://youtube.com' },
          { id: 'twitch', label: 'TWITCH', url: 'https://twitch.tv' },
          { id: 'bilibili', label: 'BILIBILI', url: 'https://bilibili.com' },
          { id: 'twitcasting', label: 'TWITCASTING', url: 'https://twitcasting.tv' },
          { id: 'x', label: 'X', url: 'https://x.com' },
          { id: 'tiktok', label: 'TIKTOK', url: 'https://tiktok.com' },
          { id: 'marshmallow', label: 'MARSHMALLOW', url: 'https://marshmallow-qa.com' },
          { id: 'discord', label: 'DISCORD', url: 'https://discord.com' },
          { id: 'fanbox', label: 'FANBOX', url: 'https://fanbox.cc' },
          { id: 'booth', label: 'BOOTH', url: 'https://booth.pm' }
        ]
      },
      {
        id: 'yuki-mori',
        folderMatch: 'icegirl',
        modelUrl: '/IceGIrl%20Live2D/IceGirl.model3.json',
        iconUrl: '/IceGIrl%20Live2D/icon.webp',
        firstName: 'YUKI',
        lastName: 'MORI',
        nativeFirst: '雪',
        nativeLast: '森',
        unitTitle: 'LUNARIS PRODUCTION  FIRST GENERATION',
        debutTimestamp: '2026-12-22T14:00:00Z',
        accentA: '#7b829e',
        accentB: '#c8c4d4',
        shortBio: 'Glacial archivist streaming cozy RPG marathons, whispering readings, and winter art.',
        bio: [
          'Glacial archivist drifting through quiet frostbound observatories.',
          'Cozy RPG marathons, whispering readings, and winter illustration streams.'
        ],
        specs: [
          { label: 'DEBUT DATE', value: 'NOVEMBER 02', revealPhase: 'always' },
          { label: 'SPECIES', value: 'FROST SPIRIT', revealPhase: 'always', featured: true },
          { label: 'OSHI MARK', value: '氷', revealPhase: 'always', featured: true },
          { label: 'LANGUAGES', value: 'ENGLISH, JAPANESE', revealPhase: 'always' },
          { label: 'BIRTHDAY', value: 'JANUARY 14', revealPhase: 'live' },
          { label: 'HEIGHT', value: '160 CM', revealPhase: 'live' },
          { label: 'STREAM FOCUS', value: 'RPG, ILLUSTRATION', revealPhase: 'live' },
          { label: 'FAN NAME', value: 'STARGAZERS', revealPhase: 'live' },
          { label: 'CHARACTER DESIGN', value: 'OFFICIAL STUDIO', revealPhase: 'always' },
          { label: 'LIVE2D RIG', value: 'OFFICIAL STUDIO', revealPhase: 'always' }
        ],
        traits: [
          { label: 'LIKES', value: 'Matcha lattes, stargazing, tactical RPGs, calligraphy', revealPhase: 'live' },
          { label: 'DISLIKES', value: 'Loud alarms, spicy food, crowded trains', revealPhase: 'live' },
          { label: 'FAN GUIDELINES', value: 'Artwork and stream highlights welcome under #YukiMoriArt', revealPhase: 'always' }
        ],
        hashtags: [
          { label: 'GENERAL', tag: '#YukiMori' },
          { label: 'LIVE STREAM', tag: '#YukiMoriLive' },
          { label: 'FAN ART', tag: '#YukiMoriArt' },
          { label: 'CLIPS', tag: '#YukiClips' }
        ],
        predebutLine: 'FROZEN UNTIL DEBUT',
        media: {
          videoTitle: 'YUKI DEBUT TEASER',
          liveVideoTitle: 'YUKI ORIGIN PV',
          youtubeId: '',
          videoUrl: '',
          voiceCues: [
            { id: 'greet', label: 'GREETING', audioUrl: '' },
            { id: 'whisper', label: 'WHISPER', audioUrl: '' },
            { id: 'giggle', label: 'GIGGLE', audioUrl: '' }
          ]
        },
        expressions: [],
        schedule: [
          { day: 'MON', utcHour: 14, utcMinute: 0, show: 'MOONLIT ILLUSTRATION' },
          { day: 'WED', utcHour: 15, utcMinute: 0, show: 'CHRONICLES RPG' },
          { day: 'FRI', utcHour: 13, utcMinute: 0, show: 'MIDNIGHT READING' },
          { day: 'SUN', utcHour: 14, utcMinute: 30, show: 'WINTER ZATSUDAN' }
        ],
        credits: [
          { role: 'ARTWORK', creator: 'OFFICIAL STUDIO' },
          { role: 'LIVE2D RIG', creator: 'OFFICIAL STUDIO' }
        ],
        links: [
          { id: 'youtube', label: 'YOUTUBE', url: 'https://youtube.com' },
          { id: 'twitch', label: 'TWITCH', url: 'https://twitch.tv' },
          { id: 'bilibili', label: 'BILIBILI', url: 'https://bilibili.com' },
          { id: 'x', label: 'X', url: 'https://x.com' },
          { id: 'pixiv', label: 'PIXIV', url: 'https://pixiv.net' },
          { id: 'fanbox', label: 'FANBOX', url: 'https://fanbox.cc' },
          { id: 'booth', label: 'BOOTH', url: 'https://booth.pm' },
          { id: 'marshmallow', label: 'MARSHMALLOW', url: 'https://marshmallow-qa.com' }
        ]
      },
      {
        id: 'kuroha-ren',
        folderMatch: '魔女',
        modelUrl: '/%E9%AD%94%E5%A5%B3/%E9%AD%94%E5%A5%B3.model3.json',
        iconUrl: '',
        firstName: 'KUROHA',
        lastName: 'REN',
        nativeFirst: '魔',
        nativeLast: '女',
        unitTitle: 'LUNARIS PRODUCTION  FIRST GENERATION',
        debutTimestamp: '2026-12-24T15:00:00Z',
        accentA: '#c43a3e',
        accentB: '#7b829e',
        shortBio: 'Nocturne coven witch hosting competitive arena nights, rhythm sets, and late vocals.',
        bio: [
          'Cinnabar coven witch wandering candlelit alchemy towers.',
          'Competitive arena nights, rhythm challenges, and late vocal sessions.'
        ],
        specs: [
          { label: 'DEBUT DATE', value: 'NOVEMBER 04', revealPhase: 'always' },
          { label: 'SPECIES', value: 'NOCTURNE WITCH', revealPhase: 'always', featured: true },
          { label: 'OSHI MARK', value: '魔', revealPhase: 'always', featured: true },
          { label: 'LANGUAGES', value: 'ENGLISH, JAPANESE', revealPhase: 'always' },
          { label: 'BIRTHDAY', value: 'AUGUST 09', revealPhase: 'live' },
          { label: 'HEIGHT', value: '164 CM', revealPhase: 'live' },
          { label: 'STREAM FOCUS', value: 'ACTION, RHYTHM', revealPhase: 'live' },
          { label: 'FAN NAME', value: 'FAMILIARS', revealPhase: 'live' },
          { label: 'CHARACTER DESIGN', value: 'OFFICIAL STUDIO', revealPhase: 'always' },
          { label: 'LIVE2D RIG', value: 'OFFICIAL STUDIO', revealPhase: 'always' }
        ],
        traits: [
          { label: 'LIKES', value: 'Black coffee, arcade rhythm cabinets, stormy nights', revealPhase: 'live' },
          { label: 'DISLIKES', value: 'Slow internet, overly sweet pastries', revealPhase: 'live' },
          { label: 'FAN GUIDELINES', value: 'Clips and fan creations welcome using official tags', revealPhase: 'always' }
        ],
        hashtags: [
          { label: 'GENERAL', tag: '#KurohaRen' },
          { label: 'LIVE STREAM', tag: '#RenLive' },
          { label: 'FAN ART', tag: '#RenArt' },
          { label: 'CLIPS', tag: '#RenClips' }
        ],
        predebutLine: 'WARDED UNTIL DEBUT',
        media: {
          videoTitle: 'REN DEBUT TEASER',
          liveVideoTitle: 'REN ORIGIN PV',
          youtubeId: '',
          videoUrl: '',
          voiceCues: [
            { id: 'greet', label: 'GREETING', audioUrl: '' },
            { id: 'laugh', label: 'LAUGH', audioUrl: '' },
            { id: 'spell', label: 'INCANTATION', audioUrl: '' }
          ]
        },
        expressions: [
          { id: 'cw', label: 'FAMILIAR' },
          { id: 'fz', label: 'MANTLE' },
          { id: 'h', label: 'SHADOW' },
          { id: 'hdj', label: 'RIBBON' },
          { id: 'ku', label: 'TEARS' },
          { id: 'mz', label: 'WITCH HAT' },
          { id: 'sq', label: 'ANGRY' },
          { id: 'x', label: 'SMILE' },
          { id: 'xx', label: 'STAR EYES' },
          { id: 'yj', label: 'GLASSES' },
          { id: 'zs1', label: 'CHARM I' },
          { id: 'zs2', label: 'CHARM II' }
        ],
        schedule: [
          { day: 'TUE', utcHour: 17, utcMinute: 0, show: 'RANKED ARENA' },
          { day: 'THU', utcHour: 16, utcMinute: 0, show: 'ARCADE RHYTHM' },
          { day: 'SAT', utcHour: 18, utcMinute: 0, show: 'COVEN COLLAB NIGHT' },
          { day: 'SUN', utcHour: 15, utcMinute: 0, show: 'MIDNIGHT VOCAL SET' }
        ],
        credits: [
          { role: 'ARTWORK', creator: 'OFFICIAL STUDIO' },
          { role: 'LIVE2D RIG', creator: 'OFFICIAL STUDIO' }
        ],
        links: [
          { id: 'youtube', label: 'YOUTUBE', url: 'https://youtube.com' },
          { id: 'twitch', label: 'TWITCH', url: 'https://twitch.tv' },
          { id: 'bilibili', label: 'BILIBILI', url: 'https://bilibili.com' },
          { id: 'x', label: 'X', url: 'https://x.com' },
          { id: 'tiktok', label: 'TIKTOK', url: 'https://tiktok.com' },
          { id: 'discord', label: 'DISCORD', url: 'https://discord.com' },
          { id: 'fanbox', label: 'FANBOX', url: 'https://fanbox.cc' },
          { id: 'booth', label: 'BOOTH', url: 'https://booth.pm' }
        ]
      }
    ]
  },

  media: {
    videoTitle: 'DEBUT TEASER',
    liveVideoTitle: 'ORIGIN PV',
    youtubeId: '',
    videoUrl: '',
    voiceCues: [
      { id: 'greet', label: 'GREETING', audioUrl: '' },
      { id: 'laugh', label: 'LAUGH', audioUrl: '' },
      { id: 'whisper', label: 'WHISPER', audioUrl: '' },
      { id: 'taunt', label: 'TAUNT', audioUrl: '' }
    ]
  },

  expressions: [
    { id: 'talisman', label: 'TALISMAN' },
    { id: 'hat', label: 'HAT' },
    { id: 'clothe', label: 'ROBE' },
    { id: 'heart', label: 'HEART' },
    { id: 'kirakira', label: 'SPARKLE' },
    { id: 'tears', label: 'TEARS' }
  ],

  schedule: [
    { day: 'TUE', utcHour: 13, utcMinute: 0, show: 'LATE NIGHT TALK' },
    { day: 'THU', utcHour: 14, utcMinute: 0, show: 'INDIE HORROR NIGHT' },
    { day: 'SAT', utcHour: 12, utcMinute: 0, show: 'ACOUSTIC KARAOKE' },
    { day: 'SUN', utcHour: 11, utcMinute: 0, show: 'ART AND VIEWER REVIEW' }
  ],

  credits: [
    { role: 'ARTWORK', creator: 'OFFICIAL STUDIO' },
    { role: 'LIVE2D RIG', creator: 'OFFICIAL STUDIO' }
  ],

  links: [
    { id: 'youtube', label: 'YOUTUBE', url: 'https://youtube.com' },
    { id: 'twitch', label: 'TWITCH', url: 'https://twitch.tv' },
    { id: 'bilibili', label: 'BILIBILI', url: 'https://bilibili.com' },
    { id: 'twitcasting', label: 'TWITCASTING', url: 'https://twitcasting.tv' },
    { id: 'x', label: 'X', url: 'https://x.com' },
    { id: 'tiktok', label: 'TIKTOK', url: 'https://tiktok.com' },
    { id: 'marshmallow', label: 'MARSHMALLOW', url: 'https://marshmallow-qa.com' },
    { id: 'discord', label: 'DISCORD', url: 'https://discord.com' },
    { id: 'fanbox', label: 'FANBOX', url: 'https://fanbox.cc' },
    { id: 'booth', label: 'BOOTH', url: 'https://booth.pm' }
  ]
};
