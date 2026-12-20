// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Select,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Toast,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from "../index";

afterEach(() => {
  cleanup();
});

describe("@playos/ui accessible primitives", () => {
  it("renders Button with minimum 44px mobile touch target and accessible role", () => {
    render(<Button>Pay via UPI</Button>);
    const btn = screen.getByRole("button", { name: "Pay via UPI" });
    expect(btn).toBeInTheDocument();
    expect(btn.className).toContain("min-h-[44px]");
  });

  it("renders semantic Badge variants for court slot states", () => {
    render(
      <div>
        <Badge variant="available">Available</Badge>
        <Badge variant="held">Held</Badge>
        <Badge variant="booked">Booked</Badge>
        <Badge variant="verified">Checked In</Badge>
      </div>,
    );

    expect(screen.getByText("Available").className).toContain("bg-slot-available-bg");
    expect(screen.getByText("Held").className).toContain("bg-slot-held-bg");
    expect(screen.getByText("Booked").className).toContain("line-through");
    expect(screen.getByText("Checked In").className).toContain(
      "bg-slot-checked-in-bg",
    );
  });

  it("renders Card, Input, and Select trigger with accessible roles", () => {
    render(
      <Card>
        <CardHeader>
          <CardTitle>Court 1</CardTitle>
        </CardHeader>
        <CardContent>
          <Input aria-label="Player phone" placeholder="+919876543210" />
          <Select>
            <SelectTrigger aria-label="Sport filter">
              <SelectValue placeholder="All sports" />
            </SelectTrigger>
          </Select>
        </CardContent>
      </Card>,
    );

    expect(screen.getByRole("heading", { name: "Court 1" })).toBeInTheDocument();
    expect(screen.getByLabelText("Player phone")).toHaveClass("min-h-[44px]");
    expect(screen.getByRole("combobox", { name: "Sport filter" })).toHaveClass(
      "min-h-[44px]",
    );
  });

  it("renders Dialog with accessible dialog role", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Confirm Cancellation</DialogTitle>
          <DialogDescription>100% full refund</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    expect(
      screen.getByRole("dialog", { name: "Confirm Cancellation" }),
    ).toBeInTheDocument();
  });

  it("renders mobile bottom-sheet Sheet with accessible dialog role", () => {
    render(
      <Sheet open>
        <SheetContent side="bottom">
          <SheetTitle>Checkout Drawer</SheetTitle>
          <SheetDescription>Complete payment in 05:00</SheetDescription>
        </SheetContent>
      </Sheet>,
    );

    const sheetDialog = screen.getByRole("dialog", { name: "Checkout Drawer" });
    expect(sheetDialog).toBeInTheDocument();
    expect(sheetDialog).toHaveAttribute("data-side", "bottom");
  });

  it("renders Toast notification within ToastProvider", () => {
    render(
      <ToastProvider>
        <Toast open variant="warning">
          <ToastTitle>Slot held</ToastTitle>
          <ToastDescription>Try another time slot.</ToastDescription>
        </Toast>
        <ToastViewport />
      </ToastProvider>,
    );

    expect(screen.getByText("Slot held")).toBeInTheDocument();
    expect(screen.getByText("Try another time slot.")).toBeInTheDocument();
  });
});
