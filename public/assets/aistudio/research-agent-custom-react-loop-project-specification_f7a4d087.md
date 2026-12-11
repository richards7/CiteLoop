Project 1: Research Agent with a Custom ReAct Loop
*Section A: AI with Full-Stack Development*

**Problem Statement**
Build a web application in which a user enters a research question and an AI agent searches the web, reads relevant pages and returns an answer with citations. Every step taken by the agent must be visible to the user while it is working.

**Requirements**
1. Implement the agent loop yourself. Prebuilt agent executors (for example, `AgentExecutor`) are not permitted. The loop must let the LLM choose a tool, run the tool on the backend, return the result to the LLM and repeat until a final answer is produced.
2. Provide three tools using native function calling: `web_search` (Tavily or DuckDuckGo), `fetch_page` (returns cleaned, truncated page text) and `calculator`.
3. Stream each step (reasoning, tool call and a short summary of the tool result) from the backend to the frontend using Server-Sent Events or WebSockets.
4. Add safeguards: a limit of 8 steps per question, a token budget per request, and tool errors returned to the LLM instead of crashing the application.
5. The final answer must cite only the URLs that the agent actually fetched.

**Optional Extensions (if time permits)**
- Support parallel tool calls.
- Cache repeated search queries.
- Re-implement the loop in LangGraph and compare the two versions.

**Deliverable**
A working web application with source code and README, demonstrated to the panel.