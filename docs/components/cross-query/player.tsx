"use client";

import { StoryPlayer, type StoryView } from "../story-player";
import { CacheScene } from "./cache-scene";
import { ExportScene } from "./export-scene";
import { Meta } from "./meta";
import { Scene } from "./scene";
import { stories, type View } from "./story";
import { Technical } from "./technical";

const views: [StoryView, ...StoryView[]] = [
  { name: "overview", label: "Overview", story: stories.overview, Body: Scene },
  { name: "technical", label: "Technical", story: stories.technical, Body: Technical, isWide: true },
  { name: "export", label: "Export", story: stories.export, Body: ExportScene },
  { name: "cache", label: "Caching", story: stories.cache, Body: CacheScene },
  { name: "meta", label: "Meta & logs", story: stories.meta, Body: Meta, isWide: true },
];

/** What a cross query does, step by step. `only`: see `StoryPlayer`. */
export function CrossQueryPlayer({ only }: { only?: View }) {
  return (
    <StoryPlayer label="What a cross query does, step by step" views={views} only={only} />
  );
}
