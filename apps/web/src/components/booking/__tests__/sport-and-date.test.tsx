// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DateStrip, buildIstDateStrip } from "../DateStrip";
import { SportSelector } from "../SportSelector";

describe("DateStrip & IST rollover", () => {
  afterEach(() => {
    cleanup();
  });

  it("computes 7 consecutive IST dates rolling over cleanly at 18:30 UTC", () => {
    // 2026-12-20T18:29:00Z === 2026-12-20 23:59 IST
    const beforeMidnightIst = buildIstDateStrip(
      new Date("2026-12-20T18:29:00.000Z"),
    );
    expect(beforeMidnightIst).toHaveLength(7);
    expect(beforeMidnightIst[0]?.isoDate).toBe("2026-12-20");
    expect(beforeMidnightIst[0]?.primaryLabel).toBe("Today");
    expect(beforeMidnightIst[1]?.isoDate).toBe("2026-12-21");
    expect(beforeMidnightIst[1]?.primaryLabel).toBe("Tomorrow");

    // 2026-12-20T18:31:00Z === 2026-12-21 00:01 IST
    const afterMidnightIst = buildIstDateStrip(
      new Date("2026-12-20T18:31:00.000Z"),
    );
    expect(afterMidnightIst[0]?.isoDate).toBe("2026-12-21");
    expect(afterMidnightIst[6]?.isoDate).toBe("2026-12-27");
  });

  it("selects dates interactively via aria-pressed date pills", () => {
    const onSelectDate = vi.fn();
    const dates = buildIstDateStrip(new Date("2026-12-20T10:00:00.000Z"));
    render(
      <DateStrip
        selectedDate="2026-12-20"
        onSelectDate={onSelectDate}
        dates={dates}
      />,
    );

    const tomorrowBtn = screen.getByRole("button", { name: /Tomorrow/i });
    expect(tomorrowBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(tomorrowBtn);
    expect(onSelectDate).toHaveBeenCalledWith("2026-12-21");
  });
});

describe("SportSelector DB-driven venue sports", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders strictly the venue's DB sports with local thumbnails and triggers callbacks", () => {
    const onSelectSport = vi.fn();
    const venueSports = [
      {
        slug: "badminton",
        displayName: "Badminton",
        sportAssetKey: "badminton",
      },
      {
        slug: "padel",
        displayName: "Padel",
        sportAssetKey: "pickleball",
      },
    ];

    render(
      <SportSelector
        sports={venueSports}
        selectedSportSlug="badminton"
        onSelectSport={onSelectSport}
      />,
    );

    expect(screen.getByRole("button", { name: /Badminton/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: /Padel/i })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Box Cricket/i }),
    ).not.toBeInTheDocument();

    const badmintonImg = screen.getByAltText("Badminton");
    expect(badmintonImg.getAttribute("src")).toContain("badminton.webp");

    fireEvent.click(screen.getByRole("button", { name: /Padel/i }));
    expect(onSelectSport).toHaveBeenCalledWith("padel");
  });
});
