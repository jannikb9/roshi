import { ChartColumn, Layers, Lightbulb, MessageCircle, MonitorPlay, MousePointerClick, Search, Users } from "lucide-react";

/**
 * What a problem space or a group can look like. Few on purpose: each color is a token in
 * styles.css, picked to go with the others and with the board in light and dark. The app's red and
 * orange aren't among them, as they mean a severe problem and something new.
 */
export const colors = ["gray", "blue", "green", "amber", "pink", "purple"] as const;
export type Color = (typeof colors)[number];

export const icons = {
  layers: Layers,
  video: MonitorPlay,
  chart: ChartColumn,
  pointer: MousePointerClick,
  search: Search,
  message: MessageCircle,
  users: Users,
  idea: Lightbulb,
} as const;
export type IconName = keyof typeof icons;
export const iconNames = Object.keys(icons) as IconName[];

/** What was saved, or the plain one if it's no longer offered. */
export const asColor = (name: string): Color => colors.find((c) => c === name) ?? "gray";
export const asIcon = (name: string): IconName => iconNames.find((i) => i === name) ?? "layers";
