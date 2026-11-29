import { spawn } from "node:child_process";
const npm=process.platform==="win32"?"npm.cmd":"npm";
const web=spawn(npm,["run","dev"],{stdio:"inherit"});
const worker=spawn(npm,["run","worker"],{stdio:"inherit"});
const stop=()=>{web.kill("SIGTERM");worker.kill("SIGTERM");};
process.on("SIGINT",stop);process.on("SIGTERM",stop);
