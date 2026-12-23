"use client";

import { StoryPlayer, type StoryView } from "../story-player";
import { ModesScene } from "./modes-scene";
import { LoaderScene } from "./scene";
import { loaderStories } from "./story";
import { Types } from "./types";

const views: [StoryView, ...StoryView[]] = [
  { name: "overview", label: "Overview", story: loaderStories.overview, Body: LoaderScene },
  { name: "modes", label: "Modes", story: loaderStories.modes, Body: ModesScene },
  { name: "types", label: "Types", story: loaderStories.types, Body: Types, isWide: true },
];

/** What a load does, step by step. `only`: see `StoryPlayer`. */
export function LoaderPlayer({ only }: { only?: keyof typeof loaderStories }) {
  return <StoryPlayer label="What a load does, step by step" views={views} only={only} />;
}
