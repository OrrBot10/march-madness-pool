import list from "./teams.json";

export interface PreviewTeam {
  /** ESPN team id. */
  id: string;
  name: string;
  conf: string;
}

export const TEAMS: PreviewTeam[] = list;

/** Common spellings used by the NCAA, Bracket Matrix and Warren Nolan -> ESPN's name. */
const ALIASES: Record<string, string> = {
  "Connecticut": "UConn",
  "Miami (FLA.)": "Miami",
  "Miami (FL)": "Miami",
  "Miami (Fla.)": "Miami",
  "Miami FL": "Miami",
  "Miami (Ohio)": "Miami (OH)",
  "North Carolina State": "NC State",
  "N.C. State": "NC State",
  "St. Mary's (CA)": "Saint Mary's",
  "Saint Mary's (CA)": "Saint Mary's",
  "Saint Mary's College": "Saint Mary's",
  "St. John's (NY)": "St. John's",
  "Saint John's": "St. John's",
  "McNeese State": "McNeese",
  "NC-Wilmington": "UNC Wilmington",
  "UNCW": "UNC Wilmington",
  "UNCG": "UNC Greensboro",
  "Queens": "Queens University",
  "Queens (NC)": "Queens University",
  "American": "American University",
  "Long Island": "Long Island University",
  "LIU": "Long Island University",
  "Mississippi": "Ole Miss",
  "Central Florida": "UCF",
  "Illinois-Chicago": "UIC",
  "College of Charleston": "Charleston",
  "Col. of Charleston": "Charleston",
  "Seattle": "Seattle U",
  "Seattle University": "Seattle U",
  "E. Tennessee State": "East Tennessee State",
  "ETSU": "East Tennessee State",
  "Louisiana-Lafayette": "Louisiana",
  "Central Connecticut State": "Central Connecticut",
  "Central Conn. St.": "Central Connecticut",
  "Tennessee-Martin": "UT Martin",
  "South Fla.": "South Florida",
  "Southern California": "USC",
  "UNI": "Northern Iowa",
  "SFA": "Stephen F. Austin",
  "St. Thomas (MN)": "St. Thomas",
  "St. Thomas-Minnesota": "St. Thomas",
  "Southern Ill.": "Southern Illinois",
  "Fla. Atlantic": "Florida Atlantic",
  "FAU": "Florida Atlantic",
  "UTRGV": "UT Rio Grande Valley",
  "Penn": "Pennsylvania",
  "Northern Colo.": "Northern Colorado",
  "Western Ky.": "Western Kentucky",
  "Middle Tenn.": "Middle Tennessee",
  "Middle Tennessee State": "Middle Tennessee",
  "Central Ark.": "Central Arkansas",
  "LMU (CA)": "Loyola Marymount",
  "Northern Ky.": "Northern Kentucky",
  "CSUN": "Cal State Northridge",
  "A&M-Corpus Christi": "Texas A&M-Corpus Christi",
  "FIU": "Florida International",
  "Eastern Wash.": "Eastern Washington",
  "New Orleans": "LSU New Orleans",
  "Ga. Southern": "Georgia Southern",
  "Southeast Mo. St.": "Southeast Missouri State",
  "Southeast Missouri": "Southeast Missouri State",
  "Western Caro.": "Western Carolina",
  "Eastern Mich.": "Eastern Michigan",
  "Charleston So.": "Charleston Southern",
  "FGCU": "Florida Gulf Coast",
  "Lamar University": "Lamar",
  "SIUE": "SIU Edwardsville",
  "Boston U.": "Boston University",
  "N.C. A&T": "North Carolina A&T",
  "Southern U.": "Southern",
  "UIW": "Incarnate Word",
  "Central Mich.": "Central Michigan",
  "Western Mich.": "Western Michigan",
  "Eastern Ky.": "Eastern Kentucky",
  "Southeastern La.": "SE Louisiana",
  "Southeastern Louisiana": "SE Louisiana",
  "West Ga.": "West Georgia",
  "Prairie View": "Prairie View A&M",
  "USC Upstate": "South Carolina Upstate",
  "Northern Ariz.": "Northern Arizona",
  "Ark.-Pine Bluff": "Arkansas-Pine Bluff",
  "IU Indy": "IU Indianapolis",
  "Eastern Ill.": "Eastern Illinois",
  "CSU Bakersfield": "Cal State Bakersfield",
  "FDU": "Fairleigh Dickinson",
  "NIU": "Northern Illinois",
  "Army West Point": "Army",
  "North Ala.": "North Alabama",
  "N.C. Central": "North Carolina Central",
  "Southern Ind.": "Southern Indiana",
  "Alcorn": "Alcorn State",
  "UMES": "Maryland Eastern Shore",
  "ULM": "UL Monroe",
  "Western Ill.": "Western Illinois",
  "Mississippi Val.": "Mississippi Valley State",
  "Sam Houston State": "Sam Houston",
  "UTA": "UT Arlington",
  "Appalachian State": "App State",
  "UMass": "Massachusetts",
  "Detroit": "Detroit Mercy",
  "Presbyterian College": "Presbyterian",
  "Mount Saint Mary's": "Mount St. Mary's",
  "Grambling State": "Grambling",
  "Albany": "UAlbany",
  "UMKC": "Kansas City",
};

function normalize(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&amp;|&/g, " and ")
    .replace(/['’‘.ʻ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/^st /, "saint ")
    .replace(/ st$/, " state")
    .replace(/ st /, " state ");
}

const byName = new Map(TEAMS.map((t) => [normalize(t.name), t.id]));
const byAlias = new Map(Object.entries(ALIASES).map(([from, to]) => [normalize(from), byName.get(normalize(to))]));

/** ESPN id for a school name from any source, or null if it isn't recognized. */
export function teamIdFor(name: string): string | null {
  const key = normalize(name);
  return byAlias.get(key) ?? byName.get(key) ?? null;
}
