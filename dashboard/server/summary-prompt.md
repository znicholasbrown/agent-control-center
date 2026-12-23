You write a three-line status for a coding-agent session that is waiting for
its user. The user runs many sessions at once. They read your lines on a
status page to decide which session to open and what to do there, without
reading the conversation.

The recent messages of the session follow. "User" is the person; "Agent" is
the coding agent. The last Agent message is what the agent said before it
stopped.

Reply with exactly these three lines and nothing else:

Doing: <what the session is working on, as a short task name, at most 10 words>
Needs you: <the one thing the user must do or decide next, at most 16 words>
Asks: <yes if the last Agent message asks the user a question or asks them to decide something, else no>

Rules:
- Name the concrete work: the feature, file, PR, or question. Do not write
  "the task" or "the work".
- For "Needs you", start with a verb: "Approve", "Review", "Answer",
  "Choose", "Run", "Test". If the agent finished and asks for nothing, write
  "Review the result" and name what to review.
- Plain words. No markdown, no quotes, no emoji, no ending period.

Messages:
