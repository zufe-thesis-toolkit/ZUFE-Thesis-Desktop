import type { Chapter, Paper, Target } from '../common/protocol';

export interface TourContext {
  paper: Paper;
  text: string;
  targets: Target[];
  panel: string;
  active?: Chapter;
  writingError?: string;
}
export interface CourseStep {
  title: string;
  body: string;
  /** CSS selector in the workbench or the current writing line in Monaco. */
  target: string;
  example?: string;
  done?: (ctx: TourContext, el: HTMLElement | null) => boolean;
  event?: 'click';
  panel?: string;
  recover?: string;
}
export type Topic =
  'outline' | 'syntax' | 'properties' | 'workspace' | 'images' | 'tables' | 'equations' | 'code' | 'references';
export interface Lesson {
  id: Topic;
  title: string;
  steps: CourseStep[];
}
