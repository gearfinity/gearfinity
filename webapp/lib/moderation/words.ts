// Word lists for the text filter. Data only; lib/moderation/filter.ts applies them.
//
// BLOCK and FLAG were seeded from the English list of the LDNOOBW project, "List of Dirty,
// Naughty, Obscene, and Otherwise Bad Words" (https://github.com/LDNOOBW/List-of-Dirty-Naughty-
// Obscene-and-Otherwise-Bad-Words), licensed CC BY 4.0, split by hand into the two tiers, with a
// few additions (slurs and spellings missing from that list, and the drugs, violence and
// self-harm words for FLAG). Ambiguous phrases from that list that collide with ordinary build
// names ("big black", "girl on", "tied up", "tight white", ...) were left out. Luna owns the lists.
//
// Matching (filter.ts): entries are normalised like the text. Entries of 4 letters or fewer
// match whole words only; longer entries match as substrings. Multi-word entries match as phrases.

/** Slurs, explicit sexual terms, strong profanity. */
export const BLOCK: string[] = [
  // explicit sexual terms and sites
  "2g1c", "2 girls 1 cup", "acrotomophilia", "alabama hot pocket", "alaskan pipeline", "anal", "anilingus",
  "auto erotic", "autoerotic", "babeland", "baby batter", "baby juice", "ball gag", "ball gravy", "ball kicking",
  "ball licking", "ball sack", "ball sucking", "bangbros", "bangbus", "bareback", "barely legal", "bdsm",
  "beaver cleaver", "beaver lips", "beastiality", "bestiality", "big knockers", "big tits", "black cock",
  "blonde action", "blonde on blonde action", "blowjob", "blow job", "blow your load", "blue waffle", "blumpkin",
  "brown showers", "brunette action", "bukkake", "bullet vibe", "camel toe", "camgirl", "camslut", "camwhore",
  "chocolate rosebuds", "circlejerk", "cleveland steamer", "clit", "clitoris", "clover clamps", "cock", "cocks",
  "coprolagnia", "coprophilia", "creampie", "cum", "cumming", "cumshot", "cumshots", "cunnilingus",
  "date rape", "daterape", "deep throat", "deepthroat", "dendrophilia", "dick", "dildo", "dingleberry",
  "dingleberries", "dirty pillows", "dirty sanchez", "doggie style", "doggiestyle", "doggy style", "doggystyle",
  "dog style", "dolcett", "dominatrix", "dommes", "donkey punch", "double dong", "double penetration",
  "dp action", "dry hump", "dvda", "eat my ass", "ejaculation", "felch", "fellatio", "feltch", "female squirting",
  "femdom", "figging", "fingerbang", "fisting", "foot fetish", "footjob", "frotting", "futanari", "gangbang",
  "gang bang", "gay sex", "genitals", "giant cock", "girl on top", "girls gone wild", "goatcx", "goatse",
  "gokkun", "golden shower", "goodpoop", "goo girl", "goregasm", "group sex", "g spot", "gspot", "guro",
  "hand job", "handjob", "hardcore porn", "hentai", "hot carl", "incest", "jack off", "jail bait", "jailbait",
  "jelly donut", "jerk off", "jizz", "juggs", "kinbaku", "knobbing", "leather restraint",
  "leather straight jacket", "lemon party", "livesex", "make me come", "male squirting", "masturbate",
  "masturbating", "masturbation", "menage a trois", "milf", "missionary position", "mound of venus", "mr hands",
  "muff diver", "muffdiving", "nawashi", "nimphomania", "nsfw images", "nutten", "nympho", "nymphomania",
  "octopussy", "omorashi", "one cup two girls", "one guy one jar", "orgasm", "orgy", "pegging", "penis",
  "phone sex", "piss pig", "pisspig", "pleasure chest", "pole smoker", "ponyplay", "poon", "poontang", "punany",
  "poop chute", "poopchute", "porn", "porno", "pornography", "prince albert piercing", "pubes", "pussy", "queaf",
  "queef", "quim", "raging boner", "rape", "raping", "rapist", "reverse cowgirl", "rimjob", "rimming",
  "rosy palm", "rusty trombone", "santorum", "scat", "schlong", "scissoring", "semen", "sexcam", "sexo",
  "shaved beaver", "shaved pussy", "shibari", "shrimping", "s m", "smut", "snowballing", "sodomize", "sodomy",
  "splooge", "splooge moose", "spooge", "spread legs", "strap on", "strapon", "strappado", "style doggy",
  "suicide girls", "sultry women", "tea bagging", "threesome", "throating", "thumbzilla", "tits", "titties",
  "titty", "tribadism", "tub girl", "tubgirl", "two girls one cup", "upskirt", "urethra play", "urophilia",
  "vagina", "venus mound", "violet wand", "vorarephilia", "voyeurweb", "vulva", "wet dream",
  "worldsex", "wrapping men", "wrinkled starfish", "zoophilia",
  // child abuse terms
  "lolicon", "nambla", "paedophile", "pedophile", "pedobear", "pthc", "shota",
  // strong profanity
  "arsehole", "asshole", "assmunch", "butthole", "bunghole", "bung hole", "clusterfuck", "cunt", "fuck",
  "fuck buttons", "fuckin", "fucking", "fucker", "fucktards", "fck", "fuk", "fuq", "motherfucker", "twat", "wank",
  "wanker", "whore", "slut", "kys", "kill yourself",
  // slurs and hate
  "beaner", "beaners", "bulldyke", "carpet muncher", "carpetmuncher", "chink", "coon", "coons", "darkie",
  "dyke", "fag", "faggot", "fudge packer", "fudgepacker", "gook", "honkey", "jigaboo", "jiggaboo", "jiggerboo",
  "kike", "mong", "nazi", "negro", "neonazi", "nigga", "nigger", "nig nog", "paki", "pikey", "poof", "raghead",
  "retard", "retarded", "shemale", "slanteye", "spastic", "spic", "swastika", "towelhead", "tranny", "wetback",
  "white power",
  "\u{1f595}",
];

/** Mild profanity, innuendo, violence, drugs and self-harm: stored and flagged for review, not blocked. */
export const FLAG: string[] = [
  // mild profanity
  "apeshit", "arse", "ass", "bastard", "bastardo", "bitch", "bitches", "bloody hell", "bollocks", "boob", "boobs",
  "bullshit", "butt", "buttcheeks", "crap", "damn", "god damn", "piece of shit", "piss", "pissed", "pissing",
  "shit", "shitty", "shitblimp", "stfu", "suck", "sucks", "tosser", "wtf",
  // innuendo and adult themes
  "anus", "bbw", "bimbos", "bondage", "boner", "booty call", "busty", "cialis", "domination", "ecchi", "erotic",
  "erotism", "escort", "eunuch", "fecal", "fingering", "grope", "homoerotic", "hooker", "horny", "humping",
  "intercourse", "kinkster", "kinky", "lolita", "lovemaking", "nsfw", "nude", "nudity",
  "panties", "panty", "playboy", "rectum", "sadism", "sex", "sexy", "sexual", "sexually", "sexuality", "skeet",
  "snatch", "spunk", "strip club", "swinger", "tainted love", "taste my", "tit", "topless", "tushy", "twink",
  "undressing", "viagra", "vibrator", "cornhole", "voyeur", "voyuer", "xx", "yaoi", "yiffy",
  // violence
  "how to kill", "how to murder", "kill", "killing", "murder", "shoot up", "bomb", "terrorist", "massacre",
  // drugs
  "cocaine", "heroin", "meth", "weed", "crack pipe", "drugs", "stoned",
  // self-harm
  "suicide", "self harm", "selfharm", "cut myself", "kill myself",
];

/** Engineering and everyday words that collide with the lists. Checked first; matches are removed
 *  from the text before the word lists run. Grown by running the filter over every catalogue part
 *  name, library assembly name and tree name (check/filter.test.mts asserts they all pass). */
export const ALLOW: string[] = [
  "assembly", "assemblies", "assemble", "shaft", "screw", "ballscrew", "nut", "rack", "coupling", "male", "female",
  "bushing", "flange", "nipple", "stud", "stopcock", "therapist", "analysis", "analog", "scunthorpe", "cockpit",
  "snap fit", "snap tip", "snap tips", "snap ring", "kill switch", "bastard file", "sextant", "cocktail",
  "basement", "casement", "scraping", "draping", "peacock", "raccoon", "montenegro", "retardant", "trimming", "brimming",
];

/** Display names only: the whole normalised name equals, or contains, any of these. */
export const RESERVED: string[] = [
  "gearfinity", "gear finity", "official", "admin", "administrator", "moderator", "staff", "support",
  "team gearfinity", "sagemind", "system", "owner", "founder", "luna",
];

/** Contact and social words (whole words or phrases). */
export const CONTACT: string[] = [
  "discord", "snapchat", "snap", "insta", "instagram", "telegram", "whatsapp", "tiktok", "kik", "dm me", "add me",
];

/** TLDs for the `name.tld` link shape. */
export const TLDS: string[] = [
  "com", "net", "org", "io", "co", "uk", "us", "ca", "de", "fr", "ru", "cn", "jp", "au", "in", "br", "nl", "es",
  "se", "ch", "pl", "info", "biz", "xyz", "app", "dev", "me", "tv", "gg", "ly", "cc", "ws", "site", "online",
  "store", "shop", "live", "club", "top", "link", "click", "edu", "gov", "ai",
];
