import { describe, expect, it } from "vitest";
import { acceptGenerated, cutTitle, tidyTitle } from "./title";

describe("tidyTitle", () => {
  it("turns GitHub page titles into repo: description and drops emoji", () => {
    expect(tidyTitle("GitHub - qybaihe/bla: 🛡️ BLA — Blind LLM Agents")).toBe("bla: BLA — Blind LLM Agents");
    expect(tidyTitle("GitHub - vercel/next.js")).toBe("next.js");
  });
  it("drops a short trailing site name", () => {
    expect(tidyTitle("How partitions work in Kafka | Confluent Blog")).toBe("How partitions work in Kafka");
  });
});

describe("cutTitle", () => {
  it("keeps short titles and cuts long ones at 10 words without a dangling separator", () => {
    expect(cutTitle("Short title")).toBe("Short title");
    expect(cutTitle("one two three four five six seven eight nine ten - eleven twelve")).toBe("one two three four five six seven eight nine ten…");
    expect(cutTitle("one two three four five six seven eight nine, ten eleven")).toBe("one two three four five six seven eight nine, ten…");
  });
});

describe("acceptGenerated", () => {
  it("strips quotes and labels, rejects non-titles", () => {
    expect(acceptGenerated('"BLA: MCP server against AI reverse engineering."')).toBe("BLA: MCP server against AI reverse engineering");
    expect(acceptGenerated("Title: Kafka in an hour\nExtra")).toBe("Kafka in an hour");
    expect(acceptGenerated("Kafka")).toBeNull();
    expect(acceptGenerated("a b c d e f g h i j k l")).toBeNull();
  });
});
