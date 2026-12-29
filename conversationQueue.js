function createQueue({ maxPending = 3 } = {}) {
  const jobs = new Map();
  return function run(key, work) {
    let entry = jobs.get(key);
    if (!entry) {
      entry = { tail: Promise.resolve(), pending: 0 };
      jobs.set(key, entry);
    }
    if (entry.pending >= maxPending) {
      return Promise.resolve('Tumhara pichhla sawal abhi process ho raha hai — thoda sa wait karo phir bhejo!');
    }
    entry.pending++;
    const result = entry.tail.catch(() => {}).then(work);
    entry.tail = result.catch(() => {});
    return result.finally(() => {
      entry.pending--;
      if (!entry.pending && jobs.get(key) === entry) jobs.delete(key);
    });
  };
}

module.exports = { createQueue };
