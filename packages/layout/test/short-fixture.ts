// OUR OWN synthetic short stories (an invented harbour town; no feed's text), shaped like a summary feed: 20 to 55 words, one
// picture each, a source line at the end; plus three long stories like a magazine feed with small pictures.
import type { Article } from "@epaper/core";
import { art, cutoutPng } from "./finish-fixture.js";

const SHORT: [string, string, "world" | "local"][] = [
  ["Harbour ferry returns after a month of repairs to its engine room", "The morning ferry to the eastern quay sailed again on Wednesday after engineers replaced two pumps and a length of corroded pipe that had kept it tied up for a month.", "local"],
  ["Council delays vote on market stalls", "Members said they wanted another round of talks with traders before deciding whether the stalls on Chandler Street can stay open after dark.", "local"],
  ["Northern pass closed by early snow, drivers told to take the coast road", "Road crews closed the northern pass on Wednesday night after heavy snow arrived three weeks earlier than usual and left several lorries stranded near the summit.", "world"],
  ["Library lends tools as well as books from next week", "Readers will be able to borrow drills, ladders and sewing machines on the same card they use for novels, the head librarian said.", "local"],
  ["Fishing fleet reports its best autumn catch in nine years", "Skippers put the change down to colder water offshore and a voluntary closure of the spawning grounds that most boats observed through the spring and summer.", "world"],
  ["School orchestra wins regional prize", "Thirty-two pupils from the lower school took first place with a programme that included a new piece written by their own percussion teacher.", "local"],
  ["Power restored to hill villages after overnight storm", "Engineers reconnected the last of about four thousand homes shortly before noon and warned that more high winds were expected before the weekend.", "local"],
  ["Rail operator admits timetable errors", "The company said printed timetables at six stations showed trains that had been withdrawn in October and promised new posters within days.", "world"],
  ["Bakery on Mill Lane marks its hundredth year with a street table", "The family that runs the bakery set out a long table on Saturday and served the same seeded loaf their great-grandfather first sold there.", "local"],
  ["Hospital opens evening clinic for farm workers", "The clinic will run twice a week through the harvest so that seasonal staff can see a doctor without losing a day of pay.", "local"],
  ["Divers recover anchor believed to come from a grain ship", "The iron anchor was lifted from twelve metres of water and will be soaked in fresh water for a year before it goes on show.", "world"],
  ["Swimming pool roof needs urgent work, survey finds", "Inspectors found rust in four of the main beams and advised the town to close the diving end until temporary supports have been fitted.", "local"],
  ["Two schools to share one new science block", "The shared block, due to open in two years, will hold six laboratories and a lecture room that the public can book in the evenings.", "local"],
  ["Orchard growers ask for help after hailstorm", "Growers say a ten-minute storm marked most of the late apples and that fruit which cannot be sold fresh will have to go for juice.", "world"],
  ["Museum clock strikes again after thirty silent years", "A retired watchmaker spent two winters cutting new teeth for the striking train, and the clock sounded noon for the first time on Monday.", "local"],
  ["Night buses extended to the western estates", "From January the last two buses will continue past the old depot, a change that residents had asked for at three public meetings.", "local"],
];
const sentence = (i: number) => [
  "The harbour trust published its figures on Wednesday and said the work had taken longer than anyone expected when the first survey was drawn up.",
  "Several traders along the front said they would wait to see the plans in full before saying whether they could support them.",
  "Officials described the next stage as the hardest, because the oldest part of the wall cannot be reached except at the lowest tides.",
  "A public meeting is planned for the new year, and the trust has promised to print every question it receives along with its answer.",
  "Those who remember the flood of that winter say the town has been arguing about the same stretch of stone ever since.",
][i % 5]!;
const longBody = (n: number, from: number) => Array.from({ length: n }, (_, i) => `${sentence(from + i)} ${sentence(from + i + 2)}`);

const pic = (id: string, w: number, h: number) => [{ asset_id: `ast_${id}` as const, role: "lead" as const, src: cutoutPng(w, h, true), caption: "A view of the harbour front.", credit: "Verdan Wire" }];

export function shortStories(n = SHORT.length): Article[] {
  return SHORT.slice(0, n).map(([headline, text, where], i) => art(`s${String(i).padStart(2, "0")}`, {
    headline, section: "news", tags: [], priority: 40, summary_only: true, byline: "Verdan Wire",
    url: `https://wire.example/${where}-news/story-${i}`,
    body: [{ t: "p", text }, { t: "p", text: "Verdan Wire. Original story at wire.example." }],
    images: pic(`s${i}`, i === 2 ? 960 : 480, i === 2 ? 540 : 270),
    published_at: `2026-12-02T${String(23 - i).padStart(2, "0")}:00:00Z`,
  }));
}
export function longStories(): Article[] {
  const make = (id: string, headline: string, section: string, tags: string[], n: number) => art(id, {
    headline, section, tags, priority: 50, byline: "R. Quill · Verdan Review", subhead: "What the new survey says, and what it leaves out.",
    url: `https://review.example/2026/11/${id}`, images: pic(id, 400, 300),
    body: [...longBody(n, id.length).map((text) => ({ t: "p" as const, text })), { t: "p" as const, text: "By R. Quill. Verdan Review. Original story at review.example." }],
  });
  return [
    make("seawall", "Can the old sea wall last another winter?", "harbour", ["English", "Feature", "Harbour"], 26),
    make("teachers", "The teachers who stayed when the school nearly closed", "english", ["English", "Feature", "Education", "Weblog"], 24),
    make("appeal", "A reading room asks for help", "announcements", ["Announcements", "Feature"], 12),
  ];
}
/** The shape of the draft this was built for: three long stories and seven short ones. */
export const mixedEdition = (): Article[] => [...longStories(), ...shortStories(7)];
