import { GoogleGenAI, Type } from "@google/genai";
import fs from "node:fs";
import path from "node:path";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const MODEL = "gemini-3.5-flash-lite";
const ROOT = process.cwd(); // is the folder you run the script from.
const MAX_STEPS = 10;  // stops the loop from running forever.
const MAX_CHARS = 8000; // limits how much of a file is sent back to the model.
const SKIP = new Set(["node_modules", ".git", ".env"]); // lists names the agent must never touch

// Keep the agent inside the project and away from secrets
function safePath(p: string) {
  const full = path.resolve(ROOT, p);
  if (!full.startsWith(ROOT)) throw new Error("Path outside project");
  if (full.split(path.sep).some((part) => SKIP.has(part))) {
    throw new Error("Path not allowed");
  }
  return full;
}

// Tool implementations
// The model only understands text, which is why the function returns a string and not an array.
function listFiles({ dir }: { dir: string }) {
  const entries = fs.readdirSync(safePath(dir), { withFileTypes: true });
  return entries
    .filter((e) => !SKIP.has(e.name))
    .map((e) => e.name + (e.isDirectory() ? "/" : ""))
    .join("\n");
}

function readFile({ path: p }: { path: string }) {
  const text = fs.readFileSync(safePath(p), "utf8");
  return text.length > MAX_CHARS
    ? text.slice(0, MAX_CHARS) + "\n...[truncated]"
    : text;
}

function searchText({ text }: { text: string }) {
  const results: string[] = [];
  function walk(dir: string) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(full);
        continue;
      }
      let content: string;
      try {
        content = fs.readFileSync(full, "utf8");
      } catch {
        continue;
      }
      content.split("\n").forEach((line, i) => {
        // 30 is the maximum number of result lines that go back to the model, no matter how many files they come from.
        if (line.includes(text) && results.length < 30) {
          results.push(`${path.relative(ROOT, full)}:${i + 1}: ${line.trim()}`);
        }
      });
    }
  }
  walk(ROOT);
  return results.join("\n") || "No matches";
}

const impl: Record<string, (args: any) => string> = {
  list_files: listFiles,
  read_file: readFile,
  search: searchText,
};

// Tool definitions the model sees
const tools = [
  {
    functionDeclarations: [
      {
        name: "list_files",
        description: "List files and folders in a directory. Use '.' for the project root.",
        parameters: {
          type: Type.OBJECT,
          properties: { dir: { type: Type.STRING, description: "Directory path" } },
          required: ["dir"],
        },
      },
      {
        name: "read_file",
        description: "Read the text content of a file.",
        parameters: {
          type: Type.OBJECT,
          properties: { path: { type: Type.STRING, description: "File path" } },
          required: ["path"],
        },
      },
      {
        name: "search",
        description: "Find lines containing a piece of text across all project files.",
        parameters: {
          type: Type.OBJECT,
          properties: { text: { type: Type.STRING, description: "Text to find" } },
          required: ["text"],
        },
      },
    ],
  },
];

// The agent loop
async function runAgent(question: string) {
  const contents: any[] = [{ role: "user", parts: [{ text: question }] }];

  // Repeat up to 10 times. Each round is one “think, act” cycle.
  // The limit is a safety net so a confused agent can’t loop forever and burn money.
  for (let step = 0; step < MAX_STEPS; step++) {
    const res = await ai.models.generateContent({
      model: MODEL,
      contents,
      config: { tools },
    });

    const calls = res.functionCalls;
    if (!calls || calls.length === 0) return res.text; // no tool call = final answer

    // Add the model's whole reply to the history
    contents.push(res.candidates![0].content);

    // Run each requested tool and send the results back
    const parts = calls.map((call) => {
      console.log(`[tool] ${call.name}`, call.args);
      let result: string;
      try {
        result = impl[call.name!](call.args);
      } catch (e) {
        result = "Error: " + (e as Error).message;
      }
      return { functionResponse: { name: call.name, response: { result } } };
    });
    contents.push({ role: "user", parts });
  }
  return "Stopped: reached the max number of steps.";
}

const question = process.argv[2] ?? "What does this project do?";
console.log(await runAgent(question));