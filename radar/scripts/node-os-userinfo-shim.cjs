const os = require("node:os");

try {
  os.userInfo();
} catch (error) {
  if (error && error.code === "ERR_SYSTEM_ERROR") {
    os.userInfo = () => ({
      uid: -1,
      gid: -1,
      username: process.env.USERNAME || "local-user",
      homedir: process.env.USERPROFILE || process.cwd(),
      shell: null,
    });
  } else {
    throw error;
  }
}
