"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { CacheScene } from "./cache-scene";
import { ExportScene } from "./export-scene";
import { Meta } from "./meta";
import { Scene } from "./scene";
import { at, stories, type View } from "./story";
import { Technical } from "./technical";

const views: [View, string, () => ReactNode][] = [
  ["overview", "Overview", Scene],
  ["technical", "Technical", Technical],
  ["export", "Export", ExportScene],
  ["cache", "Caching", CacheScene],
  ["meta", "Meta & logs", Meta],
];
const speeds = [0.5, 1, 2, 4];

const reducedMotion = "(prefers-reduced-motion: reduce)";
const subscribeToMotion = (onChange: () => void) => {
  const query = window.matchMedia(reducedMotion);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/** The animations of cross-query.css, without the transitions of the buttons. */
const findAnimations = (root: HTMLElement): CSSAnimation[] =>
  root
    .getAnimations({ subtree: true })
    .filter(
      (animation): animation is CSSAnimation =>
        animation instanceof CSSAnimation && animation.animationName.startsWith("fb-cq-")
    );

const isConnected = ({ effect }: CSSAnimation) =>
  effect instanceof KeyframeEffect && effect.target?.isConnected === true;

const Toggle = ({
  isOn,
  onClick,
  children,
}: {
  isOn: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button type="button" className="fb-cq-toggle" aria-pressed={isOn} onClick={onClick}>
    {children}
  </button>
);

const icons = {
  pause: <path d="M9 6v12M15 6v12" />,
  play: <path d="M8 5.5v13l11-6.5z" fill="currentColor" />,
  replay: <path d="M5 12a7 7 0 1 0 2.4-5.3M5 4v4h4" />,
};

/**
 * What a cross query does, step by step. The animations are in CSS only
 * (cross-query.css), all on the same clock: the player starts them when they are
 * visible, moves them to a step and changes their speed. When the user prefers
 * reduced motion, nothing moves: each step shows its end.
 * `only`: the view to show, without the tabs.
 */
export function CrossQueryPlayer({ only }: { only?: View }) {
  const rootRef = useRef<HTMLElement>(null);
  // kept: getAnimations() doesn't return the finished ones
  const animationsRef = useRef<CSSAnimation[]>([]);
  const isNewStoryRef = useRef(false);
  const [view, setView] = useState<View>(only ?? "overview");
  const [step, setStep] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isVisible, setIsVisible] = useState(false);
  const [isEnded, setIsEnded] = useState(false);
  const isStill = useSyncExternalStore(
    subscribeToMotion,
    () => window.matchMedia(reducedMotion).matches,
    () => false
  );
  const isRunning = isPlaying && isVisible && !isStill;
  const { steps, starts, duration } = stories[view];
  const Body = views.find(([name]) => name === view)?.[2] ?? Scene;

  /** The one of the root lasts from the start to the end: it's the clock. */
  const getTime = () => {
    const clock = animationsRef.current.find(
      ({ animationName }) => animationName === "fb-cq-clock"
    );
    return Number(clock?.currentTime ?? 0) / 1000;
  };
  const seek = (seconds: number) => {
    for (const animation of animationsRef.current) {
      animation.currentTime = seconds * 1000;
    }
  };

  /** Where a step is shown from: just before the next one, when nothing moves. */
  const timeOf = (index: number) =>
    isStill ? (starts[index + 1] ?? duration) - 0.05 : (starts[index] ?? 0);

  // the animations of a new view start at 0: move them to the time of the clock
  useLayoutEffect(() => {
    if (rootRef.current === null) {
      return;
    }
    const seconds = isNewStoryRef.current ? timeOf(0) : getTime();
    isNewStoryRef.current = false;
    animationsRef.current = [
      ...new Set([...animationsRef.current, ...findAnimations(rootRef.current)]),
    ].filter(isConnected);
    for (const animation of animationsRef.current) {
      animation.playbackRate = speed;
    }
    seek(seconds);
  }, [view, speed]);

  const goTo = (index: number) => {
    seek(timeOf(index));
    setStep(index);
    setIsEnded(false);
    setIsPlaying(true);
  };

  /** The views of a same story keep the time, the others start from the beginning. */
  const show = (next: View) => {
    if (stories[next].starts !== starts) {
      isNewStoryRef.current = true;
      setStep(0);
      setIsEnded(false);
      setIsPlaying(true);
    }
    setView(next);
  };

  useEffect(() => {
    if (isStill) {
      goTo(0);
    }
  }, [isStill]);

  useEffect(() => {
    const root = rootRef.current;
    if (root === null) {
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setIsVisible(entry?.isIntersecting === true),
      // it crosses the middle of the screen: also works when it is taller than it
      { rootMargin: "-35% 0px" }
    );
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isRunning) {
      return;
    }
    let frame = 0;
    const follow = () => {
      const seconds = getTime();
      setStep(Math.max(0, starts.findLastIndex((start) => seconds >= start)));
      if (seconds >= duration) {
        setIsEnded(true);
        setIsPlaying(false);
        return;
      }
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [isRunning, starts, duration]);

  const action = isEnded ? "replay" : isPlaying ? "pause" : "play";
  return (
    <figure
      ref={rootRef}
      className="fb-plate fb-cq not-prose my-6"
      style={at(0, { "--duration": `${duration}s` })}
      data-running={isRunning}
      aria-label="What a cross query does, step by step"
    >
      <span className="fb-tick-bl" />
      <span className="fb-tick-br" />
      <div className="fb-plate-bar fb-cq-bar">
        {only === undefined ? (
          <div role="group" aria-label="View" className="fb-cq-group">
            {views.map(([name, label]) => (
              <Toggle key={name} isOn={view === name} onClick={() => show(name)}>
                {label}
              </Toggle>
            ))}
          </div>
        ) : (
          <p className="fb-cq-only">{views.find(([name]) => name === only)?.[1]}</p>
        )}
        <div role="group" aria-label="Playback speed" className="fb-cq-group fb-cq-motion">
          {speeds.map((value) => (
            <Toggle key={value} isOn={speed === value} onClick={() => setSpeed(value)}>
              {value}×
            </Toggle>
          ))}
        </div>
      </div>

      <div className={`fb-cq-stage ${view === "technical" || view === "meta" ? "" : "fb-cq-stage-scene"}`}>
        {/* all of them take the same place: the height doesn't change */}
        <div className="fb-cq-texts">
          {steps.map((item, i) => (
            <div key={item.label} className="fb-cq-text" data-active={step === i}>
              <p className="fb-cq-title">{item.title}</p>
              <p className="text-fd-muted-foreground">{item.text}</p>
              {item.code === undefined ? null : (
                <pre className="fb-code fb-cq-snippet">{item.code}</pre>
              )}
            </div>
          ))}
        </div>
        <Body />
      </div>

      <div className="fb-cq-controls">
        <button
          type="button"
          className="fb-cq-play fb-cq-motion"
          aria-label={{ pause: "Pause", play: "Play", replay: "Replay" }[action]}
          onClick={() => (isEnded ? goTo(0) : setIsPlaying(!isPlaying))}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            {icons[action]}
          </svg>
        </button>
        <ol className="fb-cq-steps">
          {steps.map((item, i) => (
            <li key={item.label}>
              <button
                type="button"
                className="fb-cq-step"
                aria-current={step === i ? "step" : undefined}
                onClick={() => goTo(i)}
              >
                <span className="fb-cq-progress">
                  <span style={at(starts[i] ?? 0, { "--length": `${item.seconds}s` })} />
                </span>
                {item.label}
              </button>
            </li>
          ))}
        </ol>
      </div>
    </figure>
  );
}
