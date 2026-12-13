const { isMainThread } = require('node:worker_threads');

module.exports = function (source) {
  if (isMainThread) throw new Error('Expected the loader to run in a worker');
  return source;
};
