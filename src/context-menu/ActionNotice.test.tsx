import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { act, cleanup, render } from "@testing-library/react";
import { ActionNotice, DONE_NOTICE_MS } from "./ActionNotice";

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

test.each([
  { failed: false, closed: 1 },
  { failed: true, closed: 0 },
])("時間がたつと成功だけを閉じる（%o）", ({ failed, closed }) => {
  let count = 0;
  const onClose = () => {
    count += 1;
  };
  render(<ActionNotice result={{ text: "結果", failed }} onClose={onClose} />);
  act(() => {
    jest.advanceTimersByTime(DONE_NOTICE_MS - 1);
  });
  expect(count).toBe(0);
  act(() => {
    jest.advanceTimersByTime(1);
  });
  expect(count).toBe(closed);
});
