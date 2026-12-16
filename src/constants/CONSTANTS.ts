import { numberOfConferences } from "@/src/components/Add-To-Firebase/teamStatURLUtils";

// UI
export const SMALL_BREAK_POINT = 640;
export const MEDIUM_BREAK_POINT = 768;
export const LARGE_BREAK_POINT = 1024;
export const XL_LARGE_BREAK_POINT = 1400;
export const XXL_LARGE_BREAK_POINT = 1700;
export const XXXL_LARGE_BREAK_POINT = 2040;
export const TOURNAMENT_BREAK_POINT = 2350;

export const DEFAULT_FONT_SIZE = "1rem";
export const TOURNAMENT_ROUND_COLUMN_WIDTH = "20.75rem";
export const TOURNAMENT_ROUND_BUTTON_WITH_BACK_BUTTON_WIDTH = "17.75rem";
export const TOURNAMENT_ROUND_BACK_BUTTON_WIDTH = "3rem";
export const TOURAMENT_CHAMPION_RIBBON_HEIGHT = "14rem";

// App Colors
export const PRIMARY_COLOR = "#ea580c";
export const SECONDARY_COLOR = "#57534e";
export const ACCENT_COLOR = "#f8fafc";
export const PRIMARY_TEXT_COLOR = "#000000";
export const NON_CTA_BUTTON_COLOR = "#f8fafc";
export const CONFIRMATION_GREEN = "#15803d";

// Form Validation
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 20;
export const USERNAME_REGEX = /^[a-zA-Z0-9]+$/;
export const PASSWORD_REGEX =
  /^[a-zA-Z0-9!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]*$/;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 100;

// Spam Protection
export const MIN_FORM_FILL_TIME = 500; // 0.5 seconds minimum form fill time
export const MAX_FORM_FILL_TIME = 300000; // 5 minutes maximum form fill time
export const RATE_LIMIT_WINDOW = 60000; // 1 minute rate limit window
export const MAX_SUBMISSIONS_PER_WINDOW = 3; // Max 3 submissions per minute
export const HONEYPOT_FIELD_NAME = "website"; // Hidden field name for honeypot
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const SUSPICIOUS_PATTERNS = [
  /(.)\1{4,}/, // Repeated characters (aaaaa)
  /(.)\1{2,}(.)\2{2,}/, // Pattern repetition (abcabc)
  /^(.)\1+$/, // All same character
  /(.)\1{3,}/, // 4+ repeated characters
];

// General Gameplay
export const NUMBER_OF_TEAMS = 360;
export const SOS_MULTIPLIER = 2.15;

// Regular Season
export const POWER_CONFERENCE_LIST = [
  "acc",
  "bigTen",
  "big12",
  "sec",
  "bigEast",
  "americanAthletic",
  "atlantic10",
  "wcc",
];
export const AMOUNT_SEASON_GAMES = 30;
export const AMOUNT_NONCONFERENCE_GAMES = 15;
export const AMOUNT_CONFERENCE_GAMES = 15;
export const POINTS_PER_WIN = 75;

// Game Stats
export const PERCENT_FOULS_THAT_SHOOT_FT = 0.09;
// 5 minutes of a 40-minute game
export const OVERTIME_SHARE_OF_GAME = 1 / 8;
// A game still tied after this many overtimes is decided by a coin flip
export const MAX_OVERTIMES = 10;

// Tournament
export const NUMBER_OF_TOURNAMENT_TEAMS = 68;
export const NUMBER_OF_AT_LARGE_TEAMS =
  NUMBER_OF_TOURNAMENT_TEAMS - numberOfConferences;
export const NUMBER_OF_AT_LARGE_TEAMS_PLAYINS = 4;
export const NUMBER_OF_CONF_CHAMP_PLAYINS = 4;
export const NUMBER_OF_REGIONS = 4;
export const NUMBER_ROUND_ONE_TEAMS = 64;
export const HIGHEST_SEED = 16;

// Timeouts (in seconds)
// The season replay plays one week every 0.15 s (about 4.5 s for 30 weeks).
export const SECONDS_PER_REGULAR_SEASON_WEEK = 0.15;
export const TIMER_TRIGGER_FADE = 0.1;
export const TIMER_BETWEEN_APP_STATES = 1;
