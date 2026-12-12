import { join } from "node:path";
import childBundle from "../../build/screen-child.js" with { type: "file" };
import { ownBun, Rejected } from "../run";
import type { Reply, Request, Setup, Shown } from "./messages";

const answerWithinMs = 10_000;

/** Keeps contract evaluation in the parent. Both processes still run as the same OS user. */
export const startScreen = async ({ setup, workDir }: { setup: Setup; workDir: string }) => {
  const script = join(workDir, "screen-child.js");
  await Bun.write(script, await Bun.file(childBundle).text());

  let deliver: (reply: Reply | "ready") => void = () => {};
  const child = Bun.spawn([ownBun.command, "--no-env-file", "--no-install", script, JSON.stringify(setup)], {
    cwd: workDir,
    env: ownBun.env,
    stdio: ["ignore", "ignore", "pipe"],
    serialization: "advanced",
    ipc: (reply) => deliver(reply),
  });
  const stderr = new Response(child.stderr).text();
  const stopped = child.exited.then(async (code) => {
    throw new Rejected(`The screen process stopped with exit code ${code}\n${await stderr}`.trim());
  });
  stopped.catch(() => {});

  const stop = async () => {
    child.kill("SIGKILL");
    await child.exited;
  };

  const nextReply = () => {
    let timer: Timer;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        void stop();
        reject(new Rejected(`The screen did not answer within ${answerWithinMs / 1000} s`));
      }, answerWithinMs);
    });
    const reply = new Promise<Reply | "ready">((resolve) => (deliver = resolve));
    return Promise.race([reply, stopped, late]).finally(() => clearTimeout(timer));
  };

  try {
    if ((await nextReply()) !== "ready") throw new Rejected("Unexpected screen startup message");
  } catch (error) {
    await stop();
    throw error;
  }

  return {
    ask: async (request: Request): Promise<Shown> => {
      if (child.exitCode !== null || child.signalCode !== null) return stopped;
      const reply = nextReply();
      try {
        child.send(request);
      } catch (error) {
        reply.catch(() => {});
        throw error;
      }
      const answer = await reply;
      if (answer === "ready") throw new Rejected("The screen process restarted in the middle of a check");
      if ("error" in answer) throw new Rejected(answer.error);
      return answer;
    },
    stop,
  };
};
