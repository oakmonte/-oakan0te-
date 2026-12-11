import { memo, useRef } from "react";
import { motion, useMotionValue, useTransform } from "framer-motion";
import {
  AlertCircle,
  Ban,
  Check,
  CheckCheck,
  Clock,
  CornerUpLeft,
  Forward,
  Loader2,
  ShoppingBag,
} from "lucide-react";
import { useLongPress } from "@/hooks/use-long-press";
import { clockTime, haptic } from "@/lib/messages-format";
import {
  describeMessage,
  isJumboEmoji,
  linkify,
  type ChatMessage,
  type ReactionSummary,
  type Tick,
} from "@/lib/chat/model";
import { useMediaUrl } from "./use-media-url";
import { VoiceNote } from "./VoiceNote";
import type { EnquiryProduct, PrivatePriceCard } from "@/lib/chat/model";
import { useNavigate } from "@tanstack/react-router";
import { useBagToast } from "@/components/cart/BagToast";
import { addToCart } from "@/lib/cart";
import { COLOR_SWATCHES } from "@/lib/color-options";
import { OFF_PLATFORM_WARNING } from "@/lib/features";
import { findOffPlatformNudge, OFF_PLATFORM_NOTE } from "@/lib/chat/off-platform";

/** Where a bubble sits in a run of same-sender messages: decides which
 *  corners are tight, like WhatsApp and iMessage. */
export type GroupPosition = "single" | "first" | "middle" | "last";

type Props = {
  message: ChatMessage;
  mine: boolean;
  position: GroupPosition;
  tick: Tick | null;
  reactions?: ReactionSummary[];
  quote?: { author: string; message: ChatMessage | null } | null;
  highlight?: string;
  flash?: boolean;
  canReply: boolean;
  onMenu: (message: ChatMessage, rect: DOMRect) => void;
  onReply: (message: ChatMessage) => void;
  onDoubleTap: (message: ChatMessage) => void;
  onQuoteTap: (id: string) => void;
  onImageTap: (message: ChatMessage) => void;
  onRetry: (message: ChatMessage) => void;
  onReactionsTap: (message: ChatMessage) => void;
  /** Multi-select mode: a tap anywhere on the row toggles it, and nothing
   *  inside the bubble (play, open photo, swipe to reply) reacts. */
  selecting?: boolean;
  selected?: boolean;
  onToggleSelect?: (message: ChatMessage) => void;
  /** The copy drawn in the long-press menu, on top of the original: no id,
   *  no long-press, double-tap or swipe -- but photos still open and voice
   *  notes still play. */
  lifted?: boolean;
};

const OUTGOING = "var(--chat-outgoing, linear-gradient(180deg,#ffffff 0%,#ece7e1 100%))";
// Incoming bubbles sit on the wallpaper, so they need their own step off it
// in both schemes (styles.css, "Social surface").
const INCOMING = "var(--chat-incoming, #1f2126)";

function corners(mine: boolean, position: GroupPosition) {
  const big = "20px";
  const small = "6px";
  const topNear = position === "middle" || position === "last" ? small : big;
  const bottomNear = position === "first" || position === "middle" ? small : big;
  const tail = position === "single" || position === "last" ? "4px" : bottomNear;
  return mine
    ? { borderRadius: `${big} ${topNear} ${tail} ${big}` }
    : { borderRadius: `${topNear} ${big} ${big} ${tail}` };
}

function TickIcon({ tick, readClass }: { tick: Tick; readClass: string }) {
  if (tick === "sending") return <Clock size={12} aria-label="Sending" />;
  if (tick === "failed") return null;
  if (tick === "sent") return <Check size={15} aria-label="Sent" />;
  return (
    <CheckCheck
      size={15}
      aria-label={tick === "read" ? "Read" : "Delivered"}
      className={tick === "read" ? readClass : ""}
    />
  );
}

function HighlightedText({ text, query }: { text: string; query?: string }) {
  const parts = linkify(text);
  return (
    <>
      {parts.map((part, index) =>
        part.href ? (
          <a
            key={index}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => event.stopPropagation()}
            className="break-all underline underline-offset-2"
          >
            {part.text}
          </a>
        ) : (
          <Marked key={index} text={part.text} query={query} />
        ),
      )}
    </>
  );
}

function Marked({ text, query }: { text: string; query?: string }) {
  const needle = query?.trim().toLowerCase();
  if (!needle) return <>{text}</>;
  const out: React.ReactNode[] = [];
  const lower = text.toLowerCase();
  let from = 0;
  let index = lower.indexOf(needle);
  while (index >= 0) {
    out.push(text.slice(from, index));
    out.push(
      <mark key={index} className="rounded-[3px] bg-[#ffd33d] px-[1px] text-black">
        {text.slice(index, index + needle.length)}
      </mark>,
    );
    from = index + needle.length;
    index = lower.indexOf(needle, from);
  }
  out.push(text.slice(from));
  return <>{out}</>;
}

function Stamp({
  message,
  tick,
  overlay,
  mine,
}: {
  message: ChatMessage;
  tick: Tick | null;
  overlay?: boolean;
  mine: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-[3px] whitespace-nowrap text-[11px] leading-none ${
        overlay
          ? "rounded-full bg-black/45 px-1.5 py-[3px] text-white"
          : mine
            ? "text-chat-inverse/60"
            : "text-chat-muted"
      }`}
    >
      {message.editedAt && !message.deletedAt && <span>edited</span>}
      {clockTime(message.createdAt)}
      {/* Only my messages get a tick. `mine` is false for the jumbo-emoji
          stamp too, which sits on an incoming-coloured pill, not my bubble. */}
      {tick && (
        <TickIcon
          tick={tick}
          readClass={overlay ? "text-[#53bdeb]" : mine ? "text-chat-tick-read" : "text-chat-accent"}
        />
      )}
    </span>
  );
}

function ImageContent({
  message,
  onTap,
  hasCaption,
}: {
  message: ChatMessage;
  onTap: () => void;
  hasCaption: boolean;
}) {
  const url = useMediaUrl(message.mediaPath, message.localUrl);
  const { width = 4, height = 5 } = message.meta;
  const ratio = Math.min(1.9, Math.max(0.55, width / height));
  const displayWidth = 252;
  const displayHeight = Math.round(displayWidth / ratio);

  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onTap();
      }}
      aria-label="Open photo"
      className={`relative block overflow-hidden bg-chat-text/10 ${hasCaption ? "rounded-t-[16px]" : "rounded-[16px]"}`}
      style={{ width: displayWidth, height: displayHeight }}
    >
      {url ? (
        <img
          src={url}
          alt={message.body ?? "Photo"}
          loading="lazy"
          decoding="async"
          draggable={false}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="messages-skeleton absolute inset-0" />
      )}
      {message.status === "sending" && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/25">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white">
            <Loader2 size={22} className="animate-spin" />
          </span>
        </span>
      )}
    </button>
  );
}

export const MessageBubble = memo(function MessageBubble({
  message,
  mine,
  position,
  tick,
  reactions,
  quote,
  highlight,
  flash,
  canReply,
  onMenu,
  onReply,
  onDoubleTap,
  onQuoteTap,
  onImageTap,
  onRetry,
  onReactionsTap,
  selecting = false,
  selected = false,
  onToggleSelect,
  lifted = false,
}: Props) {
  const bubble = useRef<HTMLDivElement>(null);
  const lastTap = useRef(0);
  const x = useMotionValue(0);
  const replyOpacity = useTransform(x, [0, 56], [0, 1]);
  const replyScale = useTransform(x, [0, 56], [0.5, 1]);

  const openMenu = () => {
    if (!bubble.current) return;
    onMenu(message, bubble.current.getBoundingClientRect());
  };

  const press = useLongPress(
    () => {
      haptic(12);
      openMenu();
    },
    {
      delay: 360,
      onTap: () => {
        const now = Date.now();
        if (now - lastTap.current < 300) {
          lastTap.current = 0;
          if (!message.deletedAt && !message.status) {
            haptic();
            onDoubleTap(message);
          }
          return;
        }
        lastTap.current = now;
      },
    },
  );

  const deleted = !!message.deletedAt;
  const jumbo =
    !deleted && message.kind === "text" && !message.replyToId && isJumboEmoji(message.body);
  const isImage = !deleted && message.kind === "image";
  const hasCaption = isImage && !!message.body;
  const failed = message.status === "failed";
  const bubbleStyle = jumbo
    ? undefined
    : {
        ...corners(mine, position),
        ...(mine ? (deleted ? {} : { background: OUTGOING }) : { background: INCOMING }),
      };

  const spacing = position === "single" || position === "first" ? "mt-2" : "mt-[2px]";

  return (
    <div
      id={lifted ? undefined : `message-${message.id}`}
      className={`relative flex flex-col ${mine ? "items-end" : "items-start"} ${spacing} ${
        selecting
          ? // The reaction pill hangs below the bubble; inside the row's
            // padding here so it sits on the selected tint, not past it.
            `-mx-3 pl-12 pr-3 pt-[2px] ${reactions?.length ? "pb-5" : "pb-[2px]"} ${
              selected ? "bg-chat-accent/15" : ""
            }`
          : reactions?.length
            ? "mb-4"
            : ""
      }`}
    >
      {selecting && (
        <>
          <span
            className={`absolute left-3 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border-2 ${
              selected
                ? "border-chat-accent bg-chat-accent text-white"
                : "border-chat-text/35 text-transparent"
            }`}
            aria-hidden
          >
            <Check size={14} strokeWidth={3} />
          </span>
          <button
            type="button"
            onClick={() => onToggleSelect?.(message)}
            aria-pressed={selected}
            aria-label={`Select: ${describeMessage({ ...message, deleted: !!message.deletedAt })}`}
            className="absolute inset-0 z-20"
          />
        </>
      )}
      <div className="relative flex max-w-[82%] items-center gap-2">
        {canReply && !deleted && (
          <motion.span
            className="pointer-events-none absolute -left-9 flex h-7 w-7 items-center justify-center rounded-full bg-chat-text/10 text-chat-text"
            style={{ opacity: replyOpacity, scale: replyScale }}
            aria-hidden
          >
            <CornerUpLeft size={15} />
          </motion.span>
        )}
        {failed && mine && (
          <button
            type="button"
            onClick={() => onRetry(message)}
            aria-label="Message not sent. Tap for options"
            className="order-first flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-chat-danger active:scale-90"
          >
            <AlertCircle size={21} />
          </button>
        )}
        <motion.div
          drag={canReply && !lifted && !deleted && !message.status ? "x" : false}
          dragDirectionLock
          dragElastic={0.25}
          dragConstraints={{ left: 0, right: 72 }}
          dragSnapToOrigin
          style={{ x }}
          onDragEnd={(_, info) => {
            if (info.offset.x > 56) {
              haptic();
              onReply(message);
            }
          }}
          className="relative min-w-0 touch-pan-y"
        >
          <motion.div
            initial={message.status === "sending" ? { opacity: 0, y: 10, scale: 0.97 } : false}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ type: "spring", stiffness: 480, damping: 34 }}
          >
            <div
              ref={bubble}
              data-bubble
              {...(lifted
                ? { onContextMenu: (event: React.MouseEvent) => event.preventDefault() }
                : {
                    role: "button",
                    tabIndex: 0,
                    "aria-label": `${mine ? "You" : "Them"}: ${describeMessage({ ...message, deleted })}`,
                    onKeyDown: (event: React.KeyboardEvent) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        openMenu();
                      }
                    },
                    onContextMenu: (event: React.MouseEvent) => {
                      event.preventDefault();
                      openMenu();
                    },
                    ...press,
                  })}
              className={`relative select-none transition-shadow ${
                jumbo
                  ? ""
                  : `${isImage ? "p-[3px]" : "px-3 py-[7px]"} ${
                      mine
                        ? deleted
                          ? "border border-chat-border text-chat-muted"
                          : "text-chat-inverse"
                        : "text-chat-text shadow-[0_1px_0.5px_rgba(0,0,0,0.08)]"
                    }`
              } ${flash ? "ring-2 ring-chat-accent ring-offset-2 ring-offset-transparent" : ""}`}
              style={{ ...bubbleStyle, WebkitTouchCallout: "none" }}
            >
              {message.forwarded && !deleted && (
                <p
                  className={`flex items-center gap-1 pb-0.5 text-[12px] italic ${
                    isImage ? "px-2 pt-1" : ""
                  } ${mine ? "text-chat-inverse/60" : "text-chat-muted"}`}
                >
                  <Forward size={12} /> Forwarded
                </p>
              )}

              {quote && !deleted && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    if (quote.message) onQuoteTap(quote.message.id);
                  }}
                  className={`mb-1 flex w-full min-w-[140px] overflow-hidden rounded-[10px] text-left ${
                    mine ? "bg-chat-inverse/10" : "bg-chat-text/[0.06]"
                  }`}
                >
                  <span className="w-[3px] shrink-0 bg-chat-accent" />
                  <span className="min-w-0 px-2 py-1.5">
                    <span
                      className={`block text-[12.5px] font-semibold ${
                        mine ? "text-chat-inverse" : "text-chat-accent"
                      }`}
                    >
                      {quote.author}
                    </span>
                    <span
                      className={`line-clamp-2 text-[13px] leading-snug ${
                        mine ? "text-chat-inverse/70" : "text-chat-muted"
                      }`}
                    >
                      {quote.message
                        ? describeMessage({ ...quote.message, deleted: !!quote.message.deletedAt })
                        : "Original message unavailable"}
                    </span>
                  </span>
                </button>
              )}

              {deleted ? (
                <p className="flex items-center gap-1.5 text-[14.5px] italic">
                  <Ban size={14} />
                  {mine ? "You deleted this message" : "This message was deleted"}
                  <span className="ml-1 inline-flex">
                    <Stamp message={message} tick={null} mine={false} />
                  </span>
                </p>
              ) : jumbo ? (
                <div className="flex flex-col items-end">
                  <p className="text-[46px] leading-[1.1]">{message.body}</p>
                  <span
                    className="mt-0.5 rounded-full px-2 py-[3px]"
                    style={{ background: INCOMING }}
                  >
                    <Stamp message={message} tick={tick} mine={false} />
                  </span>
                </div>
              ) : message.kind === "image" ? (
                <>
                  <div className="relative">
                    <ImageContent
                      message={message}
                      onTap={() => onImageTap(message)}
                      hasCaption={hasCaption}
                    />
                    {!hasCaption && (
                      <span className="absolute bottom-1.5 right-1.5">
                        <Stamp message={message} tick={tick} overlay mine={mine} />
                      </span>
                    )}
                  </div>
                  {hasCaption && (
                    <p className="max-w-[252px] whitespace-pre-wrap break-words px-2 pb-1 pt-1.5 text-[15px] leading-[1.35]">
                      <HighlightedText text={message.body ?? ""} query={highlight} />
                      <span className="inline-block w-[72px]" aria-hidden />
                      <span className="absolute bottom-[7px] right-2.5">
                        <Stamp message={message} tick={tick} mine={mine} />
                      </span>
                    </p>
                  )}
                </>
              ) : message.kind === "audio" ? (
                <div className="py-0.5">
                  <VoiceNote
                    message={message}
                    mine={mine}
                    stamp={<Stamp message={message} tick={tick} mine={mine} />}
                  />
                </div>
              ) : (
                <>
                  {message.meta.product && <ProductCard product={message.meta.product} />}
                  {message.meta.offer && <PrivatePrice offer={message.meta.offer} mine={mine} />}
                  {message.meta.offer && isAutoOfferLine(message.body) ? (
                    <p className="flex justify-end pb-0.5 pt-1">
                      <Stamp message={message} tick={tick} mine={mine} />
                    </p>
                  ) : (
                    <p className="whitespace-pre-wrap break-words text-[15.5px] leading-[1.35]">
                      <HighlightedText text={message.body ?? ""} query={highlight} />
                      {/* Reserves room on the last line so the stamp never sits on
                      top of text; the stamp itself is pinned bottom-right. */}
                      <span
                        className="inline-block"
                        style={{ width: message.editedAt ? 104 : mine ? 66 : 46 }}
                        aria-hidden
                      />
                      <span className="absolute bottom-[6px] right-3">
                        <Stamp message={message} tick={tick} mine={mine} />
                      </span>
                    </p>
                  )}
                </>
              )}
            </div>
          </motion.div>

          {reactions && reactions.length > 0 && (
            <button
              type="button"
              onClick={() => onReactionsTap(message)}
              onPointerDown={(event) => event.stopPropagation()}
              className={`absolute -bottom-[18px] ${mine ? "right-2" : "left-2"} flex items-center gap-0.5 rounded-full border-2 px-1.5 py-[2px] text-[14px] leading-none shadow-sm active:scale-95`}
              style={{ background: INCOMING, borderColor: "var(--chat-wallpaper, #0b0c0e)" }}
              aria-label={`Reactions: ${reactions.map((r) => `${r.emoji} ${r.count}`).join(", ")}`}
            >
              {reactions.slice(0, 3).map((reaction) => (
                <span key={reaction.emoji}>{reaction.emoji}</span>
              ))}
              {reactions.reduce((sum, reaction) => sum + reaction.count, 0) > 1 && (
                <span className="ml-0.5 text-[11.5px] font-semibold text-chat-muted">
                  {reactions.reduce((sum, reaction) => sum + reaction.count, 0)}
                </span>
              )}
            </button>
          )}
        </motion.div>
      </div>
      {failed && mine && (
        <button
          type="button"
          onClick={() => onRetry(message)}
          className="mt-1 px-1 text-[11.5px] font-medium text-chat-danger active:opacity-60"
        >
          Not sent · Tap to retry
        </button>
      )}
      {OFF_PLATFORM_WARNING &&
        !mine &&
        !deleted &&
        message.kind === "text" &&
        findOffPlatformNudge(message.body) && (
          <p className="mt-1 max-w-[82%] px-1 text-[11.5px] leading-snug text-chat-muted">
            {OFF_PLATFORM_NOTE}
          </p>
        )}
    </div>
  );
});

/** A storefront enquiry's subject: the piece's photos (swipeable when there
 *  are several), title and price, above the buyer's question. */
function ProductCard({ product }: { product: EnquiryProduct }) {
  return (
    <div className="-mx-1 mb-1.5 w-[236px] overflow-hidden rounded-[14px] bg-black/20">
      {product.images.length > 0 && (
        <div className="flex snap-x snap-mandatory overflow-x-auto no-scrollbar">
          {product.images.map((src) => (
            <img
              key={src}
              src={src}
              alt=""
              loading="lazy"
              className="aspect-[4/5] w-full shrink-0 snap-center object-cover"
            />
          ))}
        </div>
      )}
      <div className="px-2.5 py-2">
        <p className="truncate text-[14px] font-semibold">{product.title}</p>
        {product.price != null && (
          <p className="text-[13.5px] opacity-80">₦{product.price.toLocaleString()}</p>
        )}
      </div>
    </div>
  );
}

/** A seller's private price (api.store.private-prices): the piece, the price
 *  for this buyer, and Buy / Add to bag for them. The price here is for show
 *  -- checkout reads the offer and charges its agreed price, and refuses it
 *  for anyone but this buyer or once it's been bought. */
function PrivatePrice({ offer, mine }: { offer: PrivatePriceCard; mine: boolean }) {
  const navigate = useNavigate();
  const { toast, showBagToast } = useBagToast();
  const naira = (n: number) => `₦${n.toLocaleString()}`;
  const cut = offer.listPrice != null && offer.listPrice > offer.price;
  // Taps on the card's buttons aren't the bubble's long-press or swipe.
  const own = (event: { stopPropagation: () => void }) => event.stopPropagation();

  function addToBag() {
    if (!offer.storeId) return;
    const added = addToCart({
      productId: offer.productId,
      variantId: offer.variantId,
      title: offer.title,
      variantLabel: offer.variantLabel,
      imageUrl: offer.image,
      unitPrice: offer.price,
      storeId: offer.storeId,
      storeName: offer.storeName ?? "Store",
      // The bag checks stock when it opens, like any line.
      maxQuantity: null,
      offerId: offer.id,
      offerQuantity: offer.quantity,
    });
    haptic();
    showBagToast(
      added > 0
        ? {
            title: "Added to cart",
            detail: `${offer.title} · ${offer.quantity > 1 ? `${offer.quantity} × ` : ""}${naira(offer.price)}, your private price`,
            image: offer.image,
            viewBag: true,
          }
        : { title: "Already in your cart", detail: offer.title, image: offer.image, viewBag: true },
    );
  }

  const parts = (offer.variantLabel ?? "").split(" / ").filter(Boolean);
  const total = offer.price * offer.quantity;

  return (
    <div className="-mx-1 mb-0.5 w-[272px] overflow-hidden rounded-[18px] bg-black/20">
      {offer.image && (
        <img src={offer.image} alt="" loading="lazy" className="aspect-[4/5] w-full object-cover" />
      )}
      <div className="px-4 pb-4 pt-3.5">
        <p className="text-[12px] font-semibold uppercase tracking-[0.08em] opacity-60">
          {mine ? "Private price · only they see it" : "Your private price"}
        </p>
        <p className="mt-1.5 text-[19px] font-semibold leading-tight">{offer.title}</p>

        {parts.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {parts.map((part) => {
              const swatch = SWATCH.get(part.trim().toLowerCase());
              return (
                <span
                  key={part}
                  className="flex h-8 items-center gap-1.5 rounded-full bg-black/15 px-3 text-[14px] font-medium"
                >
                  {swatch && (
                    <span
                      aria-hidden
                      className="h-3.5 w-3.5 rounded-full border border-black/20"
                      style={{ background: swatch }}
                    />
                  )}
                  {part}
                </span>
              );
            })}
          </div>
        )}

        <div className="mt-4 flex items-baseline gap-2">
          <span className="text-[26px] font-bold leading-none tabular-nums">
            {naira(offer.price)}
          </span>
          {offer.quantity > 1 && <span className="text-[15px] opacity-60">each</span>}
        </div>
        {cut && (
          <p className="mt-1.5 text-[14px] opacity-60">
            Was <span className="line-through">{naira(offer.listPrice!)}</span>
          </p>
        )}

        {offer.quantity > 1 && (
          <div className="mt-3.5 flex items-center justify-between border-t border-current/15 pt-3 text-[15px]">
            <span className="opacity-70">{offer.quantity} pieces</span>
            <span className="font-semibold tabular-nums">{naira(total)} in all</span>
          </div>
        )}

        {!mine && (
          <div className="mt-4 flex flex-col gap-2">
            <button
              type="button"
              onPointerDown={own}
              onClick={(event) => {
                own(event);
                void navigate({
                  to: "/checkout/$productId",
                  params: { productId: offer.productId },
                  search: { variant: offer.variantId, offer: offer.id },
                });
              }}
              className="flex h-12 w-full items-center justify-center rounded-full bg-chat-text text-[16px] font-semibold text-chat-inverse active:scale-[0.98]"
            >
              {offer.quantity > 1
                ? `Buy ${offer.quantity} for ${naira(total)}`
                : `Buy for ${naira(offer.price)}`}
            </button>
            {offer.storeId && (
              <button
                type="button"
                onPointerDown={own}
                onClick={(event) => {
                  own(event);
                  addToBag();
                }}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-full border border-chat-text/30 text-[16px] font-semibold active:scale-[0.98]"
              >
                <ShoppingBag size={18} /> Add to cart
              </button>
            )}
          </div>
        )}
      </div>
      {toast}
    </div>
  );
}

// Colour names, any case, to their swatch: "Gunmetal / M" shows a dot.
const SWATCH = new Map(Object.entries(COLOR_SWATCHES).map(([k, v]) => [k.toLowerCase(), v]));

/** The line the server writes under a private price when the seller left no
 *  note -- it only repeats the card, so the card stands alone. */
function isAutoOfferLine(body: string | null | undefined): boolean {
  return !body || body.startsWith("A price just for you");
}
