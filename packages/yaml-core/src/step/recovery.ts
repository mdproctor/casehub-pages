export type RecoveryAction =
  | { kind: 'run-playbook'; playbookPath: string; vars: Record<string, unknown> }
  | { kind: 'resolved'; explanation: string }
  | { kind: 'unrecoverable'; reason: string; enrichedDetail: Record<string, unknown> }
  | { kind: 'prompt-user'; promptText: string; variableName: string;
      capability: string; metadata: Record<string, unknown> };

export interface RecoveryContext {
  readonly stepIndex: number;
  readonly stepName: string | undefined;
  readonly currentDepth: number;
  readonly maxDepth: number;
  readonly recoveryChain: ReadonlySet<string>;
}

export interface FailureRecoveryHandler {
  canRecover(failure: {
    message: string;
    failureCategory?: string;
    detail?: Record<string, unknown>;
  }): boolean;
  diagnose(
    failure: {
      message: string;
      failureCategory?: string;
      detail?: Record<string, unknown>;
    },
    context: RecoveryContext,
  ): RecoveryAction;
}

export type RecoveryOutcome =
  | { recovered: true; subResult?: { success: boolean } | undefined;
      outputVars: Record<string, unknown> }
  | { recovered: false; terminalFailure: {
      message: string; failureCategory?: string;
      detail?: Record<string, unknown>;
    } };

export class RecoveryState {
  readonly depth: number;
  readonly maxDepth: number;
  readonly chain: ReadonlySet<string>;

  private constructor(depth: number, maxDepth: number, chain: ReadonlySet<string>) {
    this.depth = depth;
    this.maxDepth = maxDepth;
    this.chain = chain;
  }

  static initial(maxDepth: number): RecoveryState {
    return new RecoveryState(0, maxDepth, new Set());
  }

  descend(playbookPath: string): RecoveryState {
    const expanded = new Set(this.chain);
    expanded.add(playbookPath);
    return new RecoveryState(this.depth + 1, this.maxDepth, expanded);
  }

  isAtLimit(): boolean {
    return this.depth >= this.maxDepth;
  }

  wouldCycle(path: string): boolean {
    return this.chain.has(path);
  }
}
