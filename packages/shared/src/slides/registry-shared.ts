import { correctOrderDefinition } from "./correctorder";
import { leaderboardDefinition } from "./leaderboard";
import { matchPairsDefinition } from "./matchpairs";
import { openTextDefinition } from "./opentext";
import { pickAnswerDefinition } from "./pickanswer";
import { pollDefinition } from "./poll";
import { shortAnswerDefinition } from "./shortanswer";
import { spinnerDefinition } from "./spinner";
import { trueFalseDefinition } from "./truefalse";
import { wordCloudDefinition } from "./wordcloud";

export const nonContentSlideDefinitions = {
  pickanswer: pickAnswerDefinition,
  leaderboard: leaderboardDefinition,
  poll: pollDefinition,
  wordcloud: wordCloudDefinition,
  opentext: openTextDefinition,
  spinner: spinnerDefinition,
  truefalse: trueFalseDefinition,
  shortanswer: shortAnswerDefinition,
  correctorder: correctOrderDefinition,
  matchpairs: matchPairsDefinition,
} as const;
