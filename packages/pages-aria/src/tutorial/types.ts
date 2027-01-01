import type { SectionContent, PlaybookBase } from '../playbook/types.js';

export interface LearningPath {
  path: string;
  title: string;
  description: string;
  labels: string[];
  tutorials: string[];
}

export interface YamlEditorSection {
  title: string;
  content?: SectionContent;
  initialYaml: string;
  expectedKeys?: string[];
  expectedStructure?: Record<string, unknown>;
  hint?: string;
  solutionYaml?: string;
  buildOnPrevious?: boolean;
}

export interface YamlEditorScenario extends PlaybookBase {
  sections: YamlEditorSection[];
}
