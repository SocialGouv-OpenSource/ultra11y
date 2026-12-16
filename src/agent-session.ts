// WHO IS AT THE KEYBOARD, as far as a tool can tell (#271). A human decision is only taken from a
// session no coding agent announces.

/** The variables coding agents set in the shells they open. */
export const AGENT_VARIABLES: readonly string[] = [
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CODEX_SANDBOX",
  "CODEX_SANDBOX_NETWORK_DISABLED",
  "CURSOR_AGENT",
  "GEMINI_CLI",
  "OPENCODE",
  "AI_AGENT",
  "AGENT",
];

/** The variable that says this command was run by a coding agent, if one does.
 *
 *  WHAT IT CANNOT SAY: an agent that announces nothing, or whose variable was unset, is not seen; a
 *  person whose terminal an agent opened is refused and has to use their own; and the name typed in
 *  the file is never authenticated. It keeps an honest session from answering for a person. Nothing
 *  here proves that one did. */
export const agentSession = (env: Record<string, string | undefined> = process.env): string | undefined =>
  AGENT_VARIABLES.find((name) => {
    const value = env[name]?.trim().toLowerCase();
    return !!value && value !== "0" && value !== "false";
  });
