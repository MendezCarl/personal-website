"""Versioned journal contract. Rendering and editor integration are separate work."""

from __future__ import annotations

import json
from typing import Annotated, Literal, Self
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

MAX_DOCUMENT_BYTES = 1_000_000
Color = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Mark(StrictModel):
    type: Literal["bold", "italic", "strike", "code", "link"]
    href: str | None = Field(default=None, max_length=2048)

    @model_validator(mode="after")
    def validate_link(self) -> Self:
        if self.type == "link":
            url = urlsplit(self.href or "")
            if url.scheme not in {"https", "http"} or not url.hostname:
                raise ValueError("Links require an absolute HTTP(S) URL")
            if url.username is not None or url.password is not None:
                raise ValueError("Links cannot contain credentials")
        elif self.href is not None:
            raise ValueError("Only link marks accept href")
        return self


class RichNode(StrictModel):
    type: Literal[
        "doc",
        "paragraph",
        "heading",
        "text",
        "hardBreak",
        "bulletList",
        "orderedList",
        "listItem",
        "blockquote",
        "codeBlock",
        "horizontalRule",
    ]
    content: list[RichNode] = Field(default_factory=list, max_length=1000)
    text: str | None = Field(default=None, max_length=100_000)
    marks: list[Mark] = Field(default_factory=list, max_length=5)
    level: int | None = Field(default=None, ge=1, le=6)

    @model_validator(mode="after")
    def validate_structure(self) -> Self:
        inline = {"text", "hardBreak"}
        blocks = {
            "paragraph",
            "heading",
            "bulletList",
            "orderedList",
            "blockquote",
            "codeBlock",
            "horizontalRule",
        }
        allowed = {
            "doc": blocks,
            "paragraph": inline,
            "heading": inline,
            "bulletList": {"listItem"},
            "orderedList": {"listItem"},
            "listItem": blocks,
            "blockquote": blocks,
            "codeBlock": {"text"},
        }
        if any(node.type not in allowed.get(self.type, set()) for node in self.content):
            raise ValueError("Invalid rich-text nesting")
        if self.type == "text":
            if not self.text:
                raise ValueError("Text nodes require nonempty text")
        elif self.text is not None or self.marks:
            raise ValueError("Only text nodes accept text and marks")
        if (self.type == "heading") != (self.level is not None):
            raise ValueError("Only headings require a level")
        return self


class TextElement(StrictModel):
    id: UUID
    type: Literal["text"]
    document: RichNode

    @model_validator(mode="after")
    def validate_root(self) -> Self:
        if self.document.type != "doc":
            raise ValueError("Rich text must start with a doc node")
        return self


class ImageElement(StrictModel):
    id: UUID
    type: Literal["photo", "sticker"]
    asset_id: UUID
    alt: str = Field(max_length=1000)
    caption: str = Field(default="", max_length=2000)
    decorative: bool = False
    # Normalized focal point; the renderer fits the image into its layout frame.
    focal_x: float = Field(default=0.5, ge=0, le=1)
    focal_y: float = Field(default=0.5, ge=0, le=1)

    @model_validator(mode="after")
    def validate_alt(self) -> Self:
        if not self.decorative and not self.alt.strip():
            raise ValueError("Nondecorative images require alt text")
        return self


class ShapeElement(StrictModel):
    id: UUID
    type: Literal["shape"]
    shape: Literal["rectangle", "ellipse"]
    color: Color


Element = Annotated[
    TextElement | ImageElement | ShapeElement, Field(discriminator="type")
]


class Placement(StrictModel):
    x: float = Field(ge=-100_000, le=100_000)
    y: float = Field(ge=0, le=100_000)
    width: float = Field(gt=0, le=100_000)
    height: float = Field(gt=0, le=100_000)
    rotation: float = Field(default=0, ge=-180, le=180)
    layer: int = Field(default=0, ge=-1000, le=1000)


class Layout(StrictModel):
    canvas_width: float = Field(gt=0, le=4096)
    min_height: float = Field(gt=0, le=100_000)
    placements: dict[UUID, Placement] = Field(max_length=200)


class Background(StrictModel):
    color: Color = "#fffdf7"
    asset_id: UUID | None = None


class JournalDocument(StrictModel):
    schema_version: Literal[1] = 1
    background: Background = Field(default_factory=Background)
    accent_color: Color = "#c46032"
    font: Literal["sans", "serif", "mono"] = "serif"
    elements: list[Element] = Field(max_length=200)
    desktop: Layout
    mobile: Layout
    reading_order: list[UUID] = Field(max_length=200)

    @model_validator(mode="after")
    def validate_references(self) -> Self:
        ids = {element.id for element in self.elements}
        if len(ids) != len(self.elements):
            raise ValueError("Element IDs must be unique")
        if set(self.reading_order) != ids or len(self.reading_order) != len(ids):
            raise ValueError("Reading order must contain each element exactly once")
        for layout in (self.desktop, self.mobile):
            if set(layout.placements) != ids:
                raise ValueError("Each layout must position every element exactly once")
        if len(self.model_dump_json().encode()) > MAX_DOCUMENT_BYTES:
            raise ValueError("Journal document exceeds the size limit")
        return self

    def asset_ids(self) -> set[str]:
        assets = {
            str(element.asset_id)
            for element in self.elements
            if isinstance(element, ImageElement)
        }
        if self.background.asset_id:
            assets.add(str(self.background.asset_id))
        return assets


def validate_document(value: dict) -> JournalDocument:
    # Bound recursive input before Pydantic descends into the rich-text tree.
    pending = [(value, 0)]
    count = 0
    while pending:
        node, depth = pending.pop()
        count += 1
        if depth > 32 or count > 20_000:
            raise ValueError("Journal document is too complex")
        if isinstance(node, dict):
            pending.extend((child, depth + 1) for child in node.values())
        elif isinstance(node, list):
            pending.extend((child, depth + 1) for child in node)
    if len(json.dumps(value, allow_nan=False).encode()) > MAX_DOCUMENT_BYTES:
        raise ValueError("Journal document exceeds the size limit")
    return JournalDocument.model_validate(value)
