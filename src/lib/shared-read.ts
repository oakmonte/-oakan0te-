/** One request shared by everything asking the same question at the same moment.
 *
 *  Only while it's on its way: once answered, the next caller asks again. And
 *  never across a change -- forget() makes the next caller start afresh, so an
 *  answer requested before something existed can't be passed off as newer. */
export function sharedRead<T>() {
  let current: { key: string; answer: Promise<T> } | null = null;
  return {
    read(key: string, ask: () => PromiseLike<T>): Promise<T> {
      if (current?.key === key) return current.answer;
      const mine = { key, answer: Promise.resolve(ask()) };
      current = mine;
      const done = () => {
        if (current === mine) current = null;
      };
      mine.answer.then(done, done);
      return mine.answer;
    },
    forget() {
      current = null;
    },
  };
}
