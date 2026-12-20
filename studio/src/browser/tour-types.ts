import type { Chapter, Paper, Target } from '../common/protocol';

export interface TourContext {
  paper: Paper;
  text: string;
  targets: Target[];
  panel: string;
  dirty: boolean;
  active?: Chapter;
  writingError?: string;
  exported: boolean;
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
export interface Lesson {
  id: string;
  title: string;
  steps: CourseStep[];
}
