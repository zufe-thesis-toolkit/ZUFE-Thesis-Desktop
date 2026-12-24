import type { Chapter, Paper, Target } from '../common/protocol';

export interface TourContext {
  paper: Paper;
  text: string;
  targets: Target[];
  panel: string;
  active?: Chapter;
  writingError?: string;
  previewError?: string;
}
export interface CourseStep {
  title: string;
  body: string;
  /** CSS selector in the workbench or the current writing line in Monaco. */
  target: string;
  example?: string;
  confirm?: boolean;
  fromLibrary?: boolean;
  /** Stop on the learner's own rendered work until they explicitly continue. */
  feedback?: {
    target: 'text' | 'block' | 'chapter' | 'author' | 'keywords-cn' | 'keywords-en';
    kind?: Target['kind'];
    description: string;
  };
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
