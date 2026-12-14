// Agent harnesses that `acc run` can start, and the prompt it gives them.
export interface Harness {
  name: string;
  bin: string;
  start(prompt: string, model: string | null): string[];
}

export const HARNESSES: Record<string, Harness> = {
  claude: {
    name: "claude",
    bin: "claude",
    start: (prompt, model) => ["claude", ...(model ? ["--model", model] : []), prompt],
  },
  codex: {
    name: "codex",
    bin: "codex",
    start: (prompt, model) => ["codex", ...(model ? ["-m", model] : []), prompt],
  },
};

export function taskPrompt(project: string, task: string, handoffPath: string): string {
  return `Continue the control-center task ${project}/${task}. Read ${handoffPath} first, then work from its Next steps.`;
}
