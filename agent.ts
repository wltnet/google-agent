import { GoogleGenAI } from "@google/genai";

console.log("start");

async function main() {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  console.log("key loaded:", !!process.env.GEMINI_API_KEY);

  const res = await ai.models.generateContent({
    model: "gemini-3.5-flash-lite",
    contents: "Say hello",
  });

  console.log("done:", res.text);
}

main().catch((err) => console.error("error:", err));
