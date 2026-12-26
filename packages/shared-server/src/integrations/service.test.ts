import { describe, expect, it } from "vitest";

import { attachWxmpTaskBookmarkRefs } from "./service";

describe("attachWxmpTaskBookmarkRefs", () => {
  it("maps wxmp task ids to bookmark ids and pipeline trace ids", () => {
    const task = {
      id: "wxmp-task-1",
      workId: "",
      title: "测试",
      author: "作者",
      status: "completed",
      progress: 100,
      downloaded: "",
      total: "",
      speed: "",
      error: null,
      fileName: null,
      resultAvailable: true,
      bookmarkId: null,
      traceId: null,
      createdAt: null,
      updatedAt: null,
    };
    const result = attachWxmpTaskBookmarkRefs(
      [task, { ...task, id: "old-wxmp-task" }],
      [{ wxmpTaskId: "wxmp-task-1", bookmarkId: "bookmark-1" }],
    );
    expect(result[0]).toMatchObject({
      bookmarkId: "bookmark-1",
      traceId: "karakeep:stage3:bookmark-1",
    });
    expect(result[1]).toMatchObject({
      bookmarkId: null,
      traceId: null,
    });
  });
});
