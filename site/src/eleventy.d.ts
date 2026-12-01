// The part of Eleventy's programmatic API build.ts uses. Eleventy ships no
// types of its own.
declare module "@11ty/eleventy" {
  interface UserConfig {
    addGlobalData(name: string, value: unknown): void;
    ignores: Set<string>;
  }

  interface Options {
    configPath?: string;
    quietMode?: boolean;
    config?: (config: UserConfig) => void;
  }

  export default class Eleventy {
    constructor(input: string, output: string, options?: Options);
    write(): Promise<unknown>;
  }
}
