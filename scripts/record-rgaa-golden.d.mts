export type Recording = "pages" | "cases" | "site";
/** Record the reference in a browser, as the engine does it today, under `rendered`. */
export function record(rendered: string, modes?: Recording[], log?: (line: string) => void): Promise<{ browser: string }>;
