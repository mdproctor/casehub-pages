import type { ResolvedStep, Result } from './walker.js';

export interface StepExecutionListener {
  beforeStep(step: ResolvedStep): void;
  afterStep(step: ResolvedStep, result: Result, detail: Record<string, unknown>): void;
  onBackgroundFailure?(stepName: string, result: Result): void;
}

export class CompositeStepExecutionListener implements StepExecutionListener {
  private readonly listeners: readonly StepExecutionListener[];

  constructor(...listeners: StepExecutionListener[]) {
    this.listeners = Object.freeze([...listeners]);
  }

  beforeStep(step: ResolvedStep): void {
    for (const listener of this.listeners) {
      try {
        listener.beforeStep(step);
      } catch (e) {
        console.warn('StepExecutionListener.beforeStep failed:', e instanceof Error ? e.message : String(e));
      }
    }
  }

  afterStep(step: ResolvedStep, result: Result, detail: Record<string, unknown>): void {
    for (const listener of this.listeners) {
      try {
        listener.afterStep(step, result, detail);
      } catch (e) {
        console.warn('StepExecutionListener.afterStep failed:', e instanceof Error ? e.message : String(e));
      }
    }
  }

  onBackgroundFailure(stepName: string, result: Result): void {
    for (const listener of this.listeners) {
      try {
        listener.onBackgroundFailure?.(stepName, result);
      } catch (e) {
        console.warn('StepExecutionListener.onBackgroundFailure failed:', e instanceof Error ? e.message : String(e));
      }
    }
  }
}
