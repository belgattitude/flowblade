"use client";

import { StoryPlayer, type StoryView } from "../story-player";
import { QueueScene, TransactionScene } from "./scene";
import { connectionStories } from "./story";

const views: [StoryView, ...StoryView[]] = [
  { name: "queue", label: "Queue", story: connectionStories.queue, Body: QueueScene },
  {
    name: "transactions",
    label: "Transactions",
    story: connectionStories.transactions,
    Body: TransactionScene,
  },
];

/** How the connections are shared, step by step. `only`: see `StoryPlayer`. */
export function ConnectionManagerPlayer({ only }: { only?: keyof typeof connectionStories }) {
  return (
    <StoryPlayer
      label="How a DuckdbConnectionManager shares its connections, step by step"
      views={views}
      only={only}
    />
  );
}
