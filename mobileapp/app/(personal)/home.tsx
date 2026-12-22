import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  FlatList,
  Animated,
  Switch,
  ViewStyle,
  StyleProp,
  LayoutChangeEvent,
  RefreshControl,
} from "react-native";
import Svg, {
  Defs,
  LinearGradient,
  Stop,
  Path,
  Circle,
} from "react-native-svg";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { COLORS } from "../../src/constants/colors";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  likePayment,
  unlikePayment,
  fetchFeed,
  addComment,
} from "../../src/services/socialService";
import {
  fetchYieldBalance,
  fetchYieldEarningsHistory,
  updateAutoEarn,
} from "../../src/services/api";
import {
  BalanceCurrency,
  formatBalance,
  formatFiatBalance,
  fiatFromTokens,
} from "../../src/utils/balanceDisplay";
import {
  YIELD_REQUEST_TIMEOUT_MS,
  describeYieldError,
  withTimeout,
} from "../../src/utils/yieldRequest";
import {
  markNotificationPromptDismissed,
  registerForPushNotificationsAsync,
  requestNotificationPermissionsAsync,
  saveNotificationPreference,
  shouldShowNotificationConsentPrompt,
} from "../../src/services/notificationService";

interface FeedItem {
  id: string;
  sender: string;
  receiver: string;
  amount: string;
  description: string;
  timestamp: string;
  likes: number;
  comments: number;
  hasLiked: boolean;
  visibility: "PUBLIC" | "FRIENDS" | "PRIVATE";
}

interface YieldSnapshot {
  apy: string;
  totalYieldEarned: string;
  explanation?: string;
}

interface Comment {
  id: string;
  user: string;
  text: string;
  time: string;
}

interface MonthlyEarningPoint {
  month: string;
  period: string;
  amount: number;
}

const createRecentMonthlyEarnings = (): MonthlyEarningPoint[] => {
  const now = new Date();
  return Array.from({ length: 12 }, (_, index) => {
    const date = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + index, 1)
    );
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth();
    return {
      month: date.toLocaleString("en-US", { month: "short", timeZone: "UTC" }),
      period: `${year}-${String(month + 1).padStart(2, "0")}`,
      amount: 0,
    };
  });
};

const INITIAL_FEED: FeedItem[] = [
  {
    id: "1",
    sender: "Ebube",
    receiver: "Tolu",
    amount: "₦5,000",
    description: "Lunch 🍕",
    timestamp: "2h ago",
    likes: 5,
    comments: 2,
    hasLiked: false,
    visibility: "PUBLIC",
  },
  {
    id: "2",
    sender: "Ejembiii",
    receiver: "Amina",
    amount: "₦12,500",
    description: "Concert tickets 🎟️",
    timestamp: "5h ago",
    likes: 12,
    comments: 4,
    hasLiked: true,
    visibility: "PUBLIC",
  },
  {
    id: "3",
    sender: "Tunde",
    receiver: "Chidi",
    amount: "₦2,000",
    description: "Taxi ride 🚕",
    timestamp: "1d ago",
    likes: 2,
    comments: 0,
    hasLiked: false,
    visibility: "FRIENDS",
  },
];

export default function HomeScreen() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"public" | "friends">("public");
  const [feed, setFeed] = useState<FeedItem[]>(INITIAL_FEED);
  const [availableBalanceXlm, setAvailableBalanceXlm] = useState(0);
  const [totalYieldEarnedXlm, setTotalYieldEarnedXlm] = useState(0);
  const [displayCurrency, setDisplayCurrency] =
    useState<BalanceCurrency>("NGN");
  const [yieldData, setYieldData] = useState<YieldSnapshot | null>(null);
  const [yieldStatus, setYieldStatus] = useState<
    "loading" | "success" | "error"
  >("loading");
  const [yieldError, setYieldError] = useState("");
  const [yieldRetryCount, setYieldRetryCount] = useState(0);
  const [chartWidth, setChartWidth] = useState(0);
  const [monthlyEarnings, setMonthlyEarnings] = useState(
    createRecentMonthlyEarnings
  );
  const [earningsHistoryStatus, setEarningsHistoryStatus] = useState<
    "idle" | "loading" | "success" | "error"
  >("idle");
  const [selectedMonthIndex, setSelectedMonthIndex] = useState(11);
  const [earningsModalVisible, setEarningsModalVisible] = useState(false);
  const [autoYieldEnabled, setAutoYieldEnabled] = useState(true);
  const [autoEarnSyncing, setAutoEarnSyncing] = useState(false);
  const [autoEarnTooltipVisible, setAutoEarnTooltipVisible] = useState(false);
  const [autoEarnDescModalVisible, setAutoEarnDescModalVisible] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [notifPromptVisible, setNotifPromptVisible] = useState(false);
  const [notifRequesting, setNotifRequesting] = useState(false);
  const [balanceMasked, setBalanceMasked] = useState(true);
  const MASKED_BALANCE = "••••••";
  const BALANCE_UNAVAILABLE = "--";
  const earningsSheetTranslateY = useRef(new Animated.Value(48)).current;
  const earningsBackdropOpacity = useRef(new Animated.Value(0)).current;
  const shimmerAnim = useRef(new Animated.Value(-1)).current;
  const earningGlowAnim = useRef(new Animated.Value(0)).current;
  const earningPulseAnim = useRef(new Animated.Value(1)).current;
  const earningOuterGlowAnim = useRef(new Animated.Value(0)).current;
  const yieldRequestRef = useRef(0);
  const earningsHistoryRequestRef = useRef(0);

  // Animated values for like heart scale per feed item
  const scaleAnims = useRef<Map<string, Animated.Value>>(new Map());

  const getScaleAnim = useCallback((id: string) => {
    if (!scaleAnims.current.has(id)) {
      scaleAnims.current.set(id, new Animated.Value(1));
    }
    return scaleAnims.current.get(id)!;
  }, []);

  // Comments Modal State
  const [commentsModalVisible, setCommentsModalVisible] = useState(false);
  const [selectedItem, setSelectedItem] = useState<FeedItem | null>(null);
  const [commentText, setCommentText] = useState("");
  const [commentsList, setCommentsList] = useState<Comment[]>([]);

  const FEED_CACHE_KEY = "feed_items_cache";
  const HOME_CURRENCY_PREF_KEY = "home_display_currency";

  const fetchYieldSnapshot = async (): Promise<YieldSnapshot> => {
    const data = await fetchYieldBalance();
    setAutoYieldEnabled(data.autoEarnEnabled);

    // Balances are XLM token amounts; NGN is derived by multiplying by the
    // configured rate, so keep the raw token figure around to redraw the card
    // in either denomination when the toggle flips.
    const parseRawBalance = (val: string | number): number => {
      if (typeof val === "number") return val;
      const sanitized = String(val).replace(/[^\d.-]/g, "");
      const parsed = Number(sanitized);
      return Number.isFinite(parsed) ? parsed : 0;
    };

    const availableXlm = parseRawBalance(data.availableBalance);
    const yieldXlm = parseRawBalance(data.totalYieldEarned);

    setAvailableBalanceXlm(availableXlm);
    setTotalYieldEarnedXlm(yieldXlm);

    // Yield analytics (monthly chart, compounding projection) stay in Naira.
    const formattedYield = formatFiatBalance(fiatFromTokens(yieldXlm));

    return {
      apy: typeof data.apy === "number" ? `${data.apy}%` : String(data.apy).includes("%") ? String(data.apy) : `${data.apy}%`,
      totalYieldEarned: formattedYield,
      explanation: data.explanation,
    };
  };

  const loadEarningsHistory = useCallback(async () => {
    const requestId = ++earningsHistoryRequestRef.current;
    const months = createRecentMonthlyEarnings();
    const from = `${months[0].period}-01`;
    const to = new Date().toISOString().slice(0, 10);
    setEarningsHistoryStatus("loading");

    try {
      const history = await fetchYieldEarningsHistory(from, to);
      if (requestId !== earningsHistoryRequestRef.current) return;

      const totalsByMonth = new Map<string, number>();
      history.forEach((item) => {
        if (item.asset.toUpperCase() !== "XLM") return;
        const amount = Number(item.amount);
        const period = item.created_at.slice(0, 7);
        if (!Number.isFinite(amount)) return;
        totalsByMonth.set(
          period,
          (totalsByMonth.get(period) ?? 0) + fiatFromTokens(amount / 1_000_000)
        );
      });

      setMonthlyEarnings(
        months.map((month) => ({
          ...month,
          amount: Number((totalsByMonth.get(month.period) ?? 0).toFixed(2)),
        }))
      );
      setSelectedMonthIndex(months.length - 1);
      setEarningsHistoryStatus("success");
    } catch {
      if (requestId !== earningsHistoryRequestRef.current) return;
      setEarningsHistoryStatus("error");
    }
  }, []);

  const withTimeout = async <T,>(
    promise: Promise<T>,
    timeoutMs: number
  ): Promise<T> => {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<T>((_, reject) => {
      timeoutId = setTimeout(
        () => reject(new Error("Request timed out. Please try again.")),
        timeoutMs
      );
    });
    try {
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    }
  };

  const loadYieldData = useCallback(async () => {
    const requestId = ++yieldRequestRef.current;
    setYieldStatus("loading");
    setYieldError("");
    try {
      const data = await withTimeout(
        fetchYieldSnapshot(),
        YIELD_REQUEST_TIMEOUT_MS
      );
      if (requestId !== yieldRequestRef.current) return;
      setYieldData(data);
      setYieldStatus("success");
    } catch (error) {
      if (requestId !== yieldRequestRef.current) return;
      setYieldError(describeYieldError(error));
      setYieldStatus("error");
    }
  }, []);

  // Balance figures derived from the raw XLM tokens, redrawn in the active
  // denomination the moment the currency preference changes.
  const availableBalanceDisplay = useMemo(
    () => formatBalance(availableBalanceXlm, displayCurrency),
    [availableBalanceXlm, displayCurrency]
  );
  const totalYieldEarnedDisplay = useMemo(
    () => formatBalance(totalYieldEarnedXlm, displayCurrency),
    [totalYieldEarnedXlm, displayCurrency]
  );

  const toggleCurrency = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined);
    setDisplayCurrency((prev) => {
      const next = prev === "NGN" ? "XLM" : "NGN";
      AsyncStorage.setItem(HOME_CURRENCY_PREF_KEY, next).catch(() => undefined);
      return next;
    });
  }, []);

  // Restore the user's saved display currency preference across app restarts.
  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(HOME_CURRENCY_PREF_KEY)
      .then((stored) => {
        if (!cancelled && (stored === "NGN" || stored === "XLM")) {
          setDisplayCurrency(stored);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // On mount: hydrate UI from cache instantly, then fetch fresh data and overwrite cache
  useEffect(() => {
    const loadFeed = async () => {
      // Step 1: Load cached feed so content is visible immediately
      try {
        const cached = await AsyncStorage.getItem(FEED_CACHE_KEY);
        if (cached !== null) {
          const cachedFeed: FeedItem[] = JSON.parse(cached);
          setFeed(cachedFeed);
        }
      } catch {
        // Cache unreadable (corrupt JSON, etc.) — INITIAL_FEED remains in state
      }

      // Step 2: Fetch fresh data from backend, update state, overwrite cache
      try {
        const fresh = await fetchFeed();
        if (fresh && fresh.length > 0) {
          setFeed(fresh);
          await AsyncStorage.setItem(FEED_CACHE_KEY, JSON.stringify(fresh));
        }
      } catch {
        // Network/server failure — cached or initial data stays visible
      }
    };

    loadFeed();
  }, []);

  useEffect(() => {
    void loadYieldData();
  }, [loadYieldData]);

  // Home is the app's one first-ask moment for push notification consent —
  // app boot (see _layout.tsx) deliberately does NOT trigger the native
  // permission dialog so it isn't burned before the user sees any context.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const shouldShow = await shouldShowNotificationConsentPrompt();
      if (!cancelled) {
        setNotifPromptVisible(shouldShow);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleEnableNotifications = useCallback(async () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
      () => undefined
    );
    setNotifRequesting(true);
    try {
      const status = await requestNotificationPermissionsAsync();
      if (status === Notifications.PermissionStatus.GRANTED) {
        await saveNotificationPreference(true);
        // Fetches the Expo push token and registers it with the backend
        // (POST /api/notifications/register) now that the user has consented.
        await registerForPushNotificationsAsync();
      }
    } finally {
      await markNotificationPromptDismissed();
      setNotifRequesting(false);
      setNotifPromptVisible(false);
    }
  }, []);

  const handleDismissNotifPrompt = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined);
    void markNotificationPromptDismissed();
    setNotifPromptVisible(false);
  }, []);

  useEffect(() => {
    const shimmerLoop = Animated.loop(
      Animated.timing(shimmerAnim, {
        toValue: 1,
        duration: 1000,
        useNativeDriver: true,
      })
    );
    shimmerLoop.start();
    return () => shimmerLoop.stop();
  }, [shimmerAnim]);

  // Glow + pulse on the earning balance card while earning is active
  useEffect(() => {
    if (!autoYieldEnabled || yieldStatus !== "success") {
      earningGlowAnim.stopAnimation();
      earningPulseAnim.stopAnimation();
      earningOuterGlowAnim.stopAnimation();
      earningGlowAnim.setValue(0);
      earningPulseAnim.setValue(1);
      earningOuterGlowAnim.setValue(0);
      return;
    }
    const glowLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(earningGlowAnim, {
          toValue: 1,
          duration: 1200,
          useNativeDriver: true,
        }),

        Animated.timing(earningGlowAnim, {
          toValue: 0.4,
          duration: 600,
          useNativeDriver: true,
        }),

        Animated.timing(earningGlowAnim, {
          toValue: 0,
          duration: 800,
          useNativeDriver: true,
        }),
      ])
    );
    // Outer glow ring pulses slower for a layered depth effect
    const outerGlowLoop = Animated.loop(
      Animated.sequence([
        Animated.delay(400),
        Animated.timing(earningOuterGlowAnim, {
          toValue: 1,
          duration: 1600,
          useNativeDriver: true,
        }),
        Animated.timing(earningOuterGlowAnim, {
          toValue: 0,
          duration: 1200,
          useNativeDriver: true,
        }),
      ])
    );
    const pulseLoop = Animated.loop(
      Animated.sequence([
        // Slight delay so the status dot follows the card glow.

        Animated.delay(250),

        Animated.timing(earningPulseAnim, {
          toValue: 1.04,
          duration: 500,
          useNativeDriver: true,
        }),

        Animated.timing(earningPulseAnim, {
          toValue: 1.07,
          duration: 450,
          useNativeDriver: true,
        }),

        Animated.timing(earningPulseAnim, {
          toValue: 1,
          duration: 700,
          useNativeDriver: true,
        }),
      ])
    );
    glowLoop.start();
    outerGlowLoop.start();
    pulseLoop.start();
    return () => {
      glowLoop.stop();
      outerGlowLoop.stop();
      pulseLoop.stop();
    };
  }, [autoYieldEnabled, yieldStatus, earningGlowAnim, earningPulseAnim, earningOuterGlowAnim]);

  const onPullRefresh = useCallback(async () => {
    setRefreshing(true);
    const yieldRefresh = loadYieldData();
    try {
      try {
        const fresh = await fetchFeed();
        if (fresh && fresh.length > 0) {
          setFeed(fresh);
          await AsyncStorage.setItem(FEED_CACHE_KEY, JSON.stringify(fresh));
        }
      } catch {
        // keep current feed
      }
    } finally {
      await yieldRefresh;
      setRefreshing(false);
    }
  }, [loadYieldData]);

  const handleLike = async (id: string) => {
    const currentItem = feed.find((f) => f.id === id);
    if (!currentItem) return;

    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
      () => undefined
    );

    const prevHasLiked = currentItem.hasLiked;
    const prevLikes = currentItem.likes;
    const newHasLiked = !prevHasLiked;
    const newLikes = prevHasLiked ? prevLikes - 1 : prevLikes + 1;

    // Scale animation for instant UI feedback
    const scale = getScaleAnim(id);
    Animated.sequence([
      Animated.spring(scale, {
        toValue: 1.3,
        useNativeDriver: true,
        friction: 3,
      }),
      Animated.spring(scale, {
        toValue: 1,
        useNativeDriver: true,
        friction: 3,
      }),
    ]).start();

    // Optimistic local update
    setFeed((prev) =>
      prev.map((f) =>
        f.id === id ? { ...f, hasLiked: newHasLiked, likes: newLikes } : f
      )
    );

    // Sync to backend
    try {
      if (newHasLiked) {
        await likePayment(id);
      } else {
        await unlikePayment(id);
      }
    } catch {
      // Revert on failure
      setFeed((prev) =>
        prev.map((f) =>
          f.id === id ? { ...f, hasLiked: prevHasLiked, likes: prevLikes } : f
        )
      );
    }
  };

  const openComments = (item: FeedItem) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(
      () => undefined
    );
    setSelectedItem(item);
    setCommentText("");
    // Seed with an empty list; new comments are appended after a successful
    // POST /api/social/comment so the drawer always reflects backend state.
    setCommentsList([]);
    setCommentsModalVisible(true);
  };

  const submitComment = async () => {
    const trimmed = commentText.trim();
    if (!trimmed || !selectedItem) return;

    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
      () => undefined
    );

    const paymentId = selectedItem.id;
    const optimistic: Comment = {
      id: `local-${Date.now()}`,
      user: "Me",
      text: trimmed,
      time: "Just now",
    };

    // Optimistic UI: show the comment + bump the count immediately.
    setCommentsList((prev) => [...prev, optimistic]);
    setCommentText("");
    setFeed((prev) =>
      prev.map((item) =>
        item.id === paymentId
          ? { ...item, comments: item.comments + 1 }
          : item
      )
    );

    try {
      const saved = await addComment(paymentId, trimmed);
      setCommentsList((prev) =>
        prev.map((c) =>
          c.id === optimistic.id
            ? {
                id: saved.id,
                user: saved.username || "Me",
                text: saved.content,
                time: "Just now",
              }
            : c
        )
      );
    } catch {
      // Revert optimistic comment + count on failure.
      setCommentsList((prev) => prev.filter((c) => c.id !== optimistic.id));
      setFeed((prev) =>
        prev.map((item) =>
          item.id === paymentId
            ? { ...item, comments: Math.max(0, item.comments - 1) }
            : item
        )
      );
    }
  };

  const openEarningsModal = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
      () => undefined
    );
    setEarningsModalVisible(true);
    void loadEarningsHistory();
    earningsSheetTranslateY.setValue(48);
    earningsBackdropOpacity.setValue(0);
    Animated.parallel([
      Animated.timing(earningsSheetTranslateY, {
        toValue: 0,
        duration: 220,
        useNativeDriver: true,
      }),
      Animated.timing(earningsBackdropOpacity, {
        toValue: 1,
        duration: 220,
        useNativeDriver: true,
      }),
    ]).start();
  };

  const closeEarningsModal = () => {
    Animated.parallel([
      Animated.timing(earningsSheetTranslateY, {
        toValue: 48,
        duration: 200,
        useNativeDriver: true,
      }),
      Animated.timing(earningsBackdropOpacity, {
        toValue: 0,
        duration: 200,
        useNativeDriver: true,
      }),
    ]).start(({ finished }: { finished: boolean }) => {
      if (finished) {
        setEarningsModalVisible(false);
      }
    });
  };

  const handleAutoYieldToggle = async (value: boolean) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
      () => undefined
    );
    const previous = autoYieldEnabled;
    setAutoYieldEnabled(value);
    setAutoEarnSyncing(true);
    try {
      await updateAutoEarn(value);
      if (value) {
        // Idle funds start sweeping into yield — confirm with a light bump.
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
          () => undefined
        );
      }
    } catch {
      // Revert on failure
      setAutoYieldEnabled(previous);
    } finally {
      setAutoEarnSyncing(false);
    }
  };

  const toggleAutoEarnTooltip = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    setAutoEarnTooltipVisible((prev) => !prev);
  };

  const openAutoEarnDescModal = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
      () => undefined
    );
    setAutoEarnDescModalVisible(true);
  };

  const closeAutoEarnDescModal = () => {
    setAutoEarnDescModalVisible(false);
  };

  const handleYieldRetry = () => {
    setYieldRetryCount((prev) => prev + 1);
    shimmerAnim.setValue(-1);
    void loadYieldData();
  };

  const shimmerTranslateX = shimmerAnim.interpolate({
    inputRange: [-1, 1],
    outputRange: [-220, 220],
  });

  const parseCurrencyAmount = (value: string) => {
    const sanitized = value.replace(/[^\d.-]/g, "");
    const parsed = Number(sanitized);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const formatCurrency = (value: number) =>
    `₦${value.toLocaleString("en-NG", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  const toggleBalanceMask = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    setBalanceMasked((prev) => !prev);
  };

  const displayBalance = (amount: string) =>
    balanceMasked ? MASKED_BALANCE : amount;

  useEffect(() => {
    if (selectedMonthIndex > monthlyEarnings.length - 1) {
      setSelectedMonthIndex(monthlyEarnings.length - 1);
    }
  }, [monthlyEarnings, selectedMonthIndex]);

  const chartHeight = 170;
  const chartPadding = { top: 18, right: 12, bottom: 28, left: 12 };

  const chartGeometry = useMemo(() => {
    if (chartWidth <= 0 || monthlyEarnings.length === 0) return null;

    const usableWidth = Math.max(
      chartWidth - chartPadding.left - chartPadding.right,
      1
    );
    const usableHeight = Math.max(
      chartHeight - chartPadding.top - chartPadding.bottom,
      1
    );
    const amounts = monthlyEarnings.map((item) => item.amount);
    const minAmount = Math.min(...amounts);
    const maxAmount = Math.max(...amounts);
    const amountRange = maxAmount - minAmount || 1;

    const points = monthlyEarnings.map((item, index) => {
      const x =
        chartPadding.left +
        (index / (monthlyEarnings.length - 1 || 1)) * usableWidth;
      const normalizedY = (item.amount - minAmount) / amountRange;
      const y = chartPadding.top + (1 - normalizedY) * usableHeight;
      return { ...item, x, y };
    });

    const linePath = points.reduce((path, point, index, arr) => {
      if (index === 0) return `M ${point.x} ${point.y}`;
      const prev = arr[index - 1];
      const cpX = (prev.x + point.x) / 2;
      return `${path} Q ${cpX} ${prev.y} ${point.x} ${point.y}`;
    }, "");

    const first = points[0];
    const last = points[points.length - 1];
    const areaBaseY = chartHeight - chartPadding.bottom;
    const areaPath = `${linePath} L ${last.x} ${areaBaseY} L ${first.x} ${areaBaseY} Z`;

    return { points, linePath, areaPath };
  }, [
    chartHeight,
    chartPadding.bottom,
    chartPadding.left,
    chartPadding.right,
    chartPadding.top,
    chartWidth,
    monthlyEarnings,
  ]);

  const SkeletonBlock = ({
    style,
    testID,
  }: {
    style?: StyleProp<ViewStyle>;
    testID?: string;
  }) => (
    <View style={[styles.skeletonBase, style]} testID={testID}>
      <Animated.View
        style={[
          styles.skeletonShimmer,
          { transform: [{ translateX: shimmerTranslateX }] },
        ]}
      />
    </View>
  );

  const filteredFeed = feed.filter((item) => {
    if (item.visibility === "PRIVATE") return false;
    if (activeTab === "friends") {
      return (
        item.visibility === "FRIENDS" ||
        item.sender === "Me" ||
        item.receiver === "Me"
      );
    }
    return true; // public feed shows all non-private
  });

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      {/* Top Header */}
      <View style={styles.header}>
        <Text style={styles.logo}>zaps</Text>
        <View style={styles.headerIcons}>
          <TouchableOpacity
            style={styles.headerBtn}
            onPress={() => router.push("/(personal)/settings")}
          >
            <Ionicons
              name="settings-outline"
              size={22}
              color={COLORS.primary}
            />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        testID="home-scroll-view"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onPullRefresh}
            tintColor={COLORS.primary}
            colors={[COLORS.primary]}
          />
        }
      >
        {/* Notification Permission Soft-Ask */}
        {notifPromptVisible && (
          <View style={styles.notifPromptCard}>
            <View style={styles.notifPromptIconWrap}>
              <Ionicons
                name="notifications-outline"
                size={20}
                color={COLORS.primary}
              />
            </View>
            <View style={styles.notifPromptTextWrap}>
              <Text style={styles.notifPromptTitle}>Stay in the loop</Text>
              <Text style={styles.notifPromptSubtitle}>
                Get notified when you receive payments and earn yield.
              </Text>
              <View style={styles.notifPromptActions}>
                <TouchableOpacity
                  style={styles.notifPromptDismissBtn}
                  onPress={handleDismissNotifPrompt}
                  disabled={notifRequesting}
                  accessibilityRole="button"
                  accessibilityLabel="Dismiss notification prompt"
                >
                  <Text style={styles.notifPromptDismissText}>Not now</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.notifPromptEnableBtn}
                  onPress={handleEnableNotifications}
                  disabled={notifRequesting}
                  accessibilityRole="button"
                  accessibilityLabel="Enable notifications"
                >
                  <Text style={styles.notifPromptEnableText}>
                    {notifRequesting ? "Enabling…" : "Enable"}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        )}

        {/* Balance Card — available and earning balances, side by side */}
        <View style={styles.balanceCard}>
          <View style={styles.balanceSplit}>
            {/* Available Balance Section */}
            <View
              style={[styles.balancePanel, styles.availablePanel]}
              testID="available-balance-section"
            >
              <View style={styles.balanceLabelRow}>
                <Text style={styles.availableLabel}>Available</Text>
                <TouchableOpacity
                  onPress={toggleBalanceMask}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel={
                    balanceMasked ? "Show balance" : "Hide balance"
                  }
                >
                  <Ionicons
                    name={balanceMasked ? "eye-outline" : "eye-off-outline"}
                    size={18}
                    color="#A9D8CF"
                  />
                </TouchableOpacity>
              </View>
              {yieldStatus === "loading" ? (
                <SkeletonBlock
                  testID="available-balance-skeleton"
                  style={[
                    styles.balanceAmountSkeleton,
                    styles.availableSkeleton,
                  ]}
                />
              ) : (
                <Text
                  style={styles.availableAmount}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  testID="available-balance-amount"
                >
                  {yieldStatus === "error"
                    ? BALANCE_UNAVAILABLE
                    : displayBalance(availableBalanceDisplay)}
                </Text>
              )}
            </View>
            <Text style={styles.balanceAmount}>
              {displayBalance(availableBalanceDisplay)}
            </Text>
          </View>

          {/* Earning Balance Section */}
          <TouchableOpacity
            style={styles.earningBalanceSection}
            activeOpacity={0.8}
            onPress={openEarningsModal}
            accessibilityRole="button"
            accessibilityLabel="Earning Balance"
            testID="earning-balance-section"
          >
            {autoYieldEnabled && yieldStatus === "success" && (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.earningBalanceGlow,
                  {
                    opacity: earningGlowAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.2, 0.75],
                    }),
                    transform: [
                      {
                        scale: earningGlowAnim.interpolate({
                          inputRange: [0, 1],
                          outputRange: [1, 1.025],
                        }),
                      },
                    ],
                  },
                ]}
                testID="earning-balance-glow"
              />
            )}
            <View style={styles.earningBalanceHeader}>
              <Animated.View
                style={[
                  styles.earningDot,
                  { transform: [{ scale: earningPulseAnim }] },
                ]}
                testID="earning-balance-pulse"
              />
              <Text style={styles.earningRowLabel}>Earning Balance</Text>
            </View>
            <Text style={styles.earningBalanceAmount}>
              {displayBalance(totalYieldEarnedDisplay)}
            </Text>
          </TouchableOpacity>

          {/* Pay / Request trigger button (#886) */}
          <TouchableOpacity
            style={styles.payRequestButton}
            onPress={() => router.push("/transfer")}
            accessibilityRole="button"
            accessibilityLabel="Pay / Request"
            testID="pay-request-button"
            activeOpacity={0.8}
          >
            <Ionicons
              name="send"
              size={18}
              color={COLORS.secondary}
              style={styles.payRequestIcon}
            />
            <Text style={styles.payRequestButtonText}>Pay / Request</Text>
          </TouchableOpacity>

          <View style={styles.quickActions}>
            <TouchableOpacity
              style={[styles.actionBtn, styles.receiveBtn]}
              onPress={() => router.push("/receive")}
            >
              <Ionicons
                name="qr-code-outline"
                size={18}
                color={COLORS.primary}
                style={{ marginRight: 6 }}
              />
              <Text style={styles.receiveBtnText}>Receive</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.actionBtn, styles.fundBtn]}
              onPress={() => router.push("/fund")}
            >
              <Ionicons
                name="swap-horizontal"
                size={18}
                color={COLORS.primary}
                style={{ marginRight: 6 }}
              />
              <Text style={styles.fundBtnText}>Fund</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.earningCardWrapper}>
          {/* Outer soft glow ring — slower pulse for layered depth */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.earningGlow,
              styles.earningOuterGlow,
              {
                opacity: earningOuterGlowAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, 0.08],
                }),
                transform: [
                  {
                    scale: earningOuterGlowAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [1.02, 1.12],
                    }),
                  },
                ],
              },
            ]}
          />
          <Animated.View
            pointerEvents="none"
            style={[
              styles.earningGlow,
              {
                opacity: earningGlowAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.04, 0.2],
                }),
                transform: [
                  {
                    scale: earningGlowAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.97, 1.05],
                    }),
                  },
                ],
              },
            ]}
          />
          <TouchableOpacity
            style={styles.earningBalanceCard}
            activeOpacity={0.9}
            onPress={openEarningsModal}
            accessibilityRole="button"
            accessibilityLabel="Earning Balance Card"
            testID="earning-balance-card"
          >
            {yieldStatus === "loading" ? (
              <View
                style={styles.earningContent}
                testID="earning-card-skeleton"
              >
                <SkeletonBlock style={styles.earningLabelSkeleton} />
                <SkeletonBlock style={styles.earningAmountSkeleton} />
                <SkeletonBlock style={styles.earningHintSkeleton} />
              </View>
            ) : yieldStatus === "error" ? (
              <View style={styles.earningContent} testID="earning-card-error">
                <Text style={styles.earningLabel}>Earning Balance</Text>
                <Text style={styles.earningErrorText}>{yieldError}</Text>
                <TouchableOpacity
                  style={styles.retryChip}
                  onPress={handleYieldRetry}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel="Retry loading yield"
                  testID="earning-card-retry"
                >
                  <Ionicons name="refresh" size={12} color={COLORS.primary} />
                  <Text style={styles.retryChipText}>Retry</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.earningContent}>
                <Text style={styles.earningLabel}>Earning Balance</Text>
                <Text style={styles.earningAmount}>
                  {totalYieldEarnedDisplay}
                </Text>
                <View style={styles.earningStatusRow}>
                  <Animated.View
                    style={[
                      styles.earningStatusDot,
                      { transform: [{ scale: earningPulseAnim }] },
                    ]}
                  />
                  <Text style={styles.earningStatusText}>
                    {autoYieldEnabled
                      ? "Your money is working"
                      : "Auto-earn is off"}
                  </Text>
                </View>
              </View>
            )}
            <View style={styles.earningIconWrap}>
              <Ionicons name="trending-up" size={20} color="#A7F3C0" />
            </View>
          </TouchableOpacity>
        </View>

        {/* Auto-Earn on Idle Funds toggle widget */}
        <View style={styles.autoEarnCard}>
          <View style={styles.autoEarnHeader}>
            <View style={styles.autoEarnIconWrap}>
              <Ionicons name="flash" size={18} color="#16A34A" />
            </View>
            <View style={styles.autoEarnTitleWrap}>
              <View style={styles.autoEarnTitleRow}>
                <TouchableOpacity
                  onPress={openAutoEarnDescModal}
                  activeOpacity={0.8}
                  accessibilityLabel="Learn about Auto-Earn yield rules"
                  accessibilityRole="button"
                >
                  <Text style={styles.autoEarnCardTitle}>
                    Auto-Earn on Idle Funds
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={toggleAutoEarnTooltip}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel="Quick definition tooltip"
                  accessibilityRole="button"
                  testID="auto-earn-tooltip-trigger"
                >
                  <Ionicons
                    name="information-circle-outline"
                    size={18}
                    color="#64748B"
                  />
                </TouchableOpacity>
              </View>
              <Text style={styles.autoEarnCardSubtitle}>
                {autoYieldEnabled
                  ? "Idle balance is actively earning yield"
                  : "Enable to sweep idle balance into yield"}
              </Text>
            </View>
            <Switch
              value={autoYieldEnabled}
              onValueChange={(val: boolean) => {
                if (val) {
                  openAutoEarnDescModal();
                } else {
                  void handleAutoYieldToggle(false);
                }
              }}
              disabled={autoEarnSyncing}
              trackColor={{ false: "#E2E8F0", true: "#34D399" }}
              thumbColor={COLORS.white}
              accessibilityLabel="Toggle Auto-Earn on Idle Funds"
              accessibilityRole="switch"
            />
          </View>
          {autoEarnTooltipVisible && (
            <View style={styles.autoEarnTooltip} testID="auto-earn-tooltip">
              <Ionicons
                name="information-circle"
                size={16}
                color="#166534"
                style={{ marginRight: 6 }}
              />
              <Text style={styles.autoEarnTooltipText}>
                Auto-Earn automatically sweeps idle funds into yield-earning vaults at competitive APYs while remaining instantly spendable.
              </Text>
            </View>
          )}
          {autoEarnSyncing && (
            <View style={styles.autoEarnSyncingRow}>
              <Ionicons name="sync" size={13} color="#64748B" />
              <Text style={styles.autoEarnSyncingText}>Saving preference…</Text>
            </View>
          )}
        </View>

        {/* Social Feed Section */}
        <View style={styles.feedContainer}>
          <Text style={styles.feedSectionTitle}>Activity</Text>
          {/* Feed Tabs — Public / Friends (#882) */}
          <View style={styles.tabBar}>
            <TouchableOpacity
              style={[
                styles.tabItem,
                activeTab === "public" && styles.tabItemActive,
              ]}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setActiveTab("public");
              }}
              activeOpacity={0.85}
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === "public" }}
              accessibilityLabel="Public Feed"
              testID="feed-tab-public"
            >
              <Text
                style={[
                  styles.tabLabel,
                  activeTab === "public" && styles.tabLabelActive,
                ]}
              >
                Public Feed
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.tabItem,
                activeTab === "friends" && styles.tabItemActive,
              ]}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setActiveTab("friends");
              }}
              activeOpacity={0.85}
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === "friends" }}
              accessibilityLabel="Friends Feed"
              testID="feed-tab-friends"
            >
              <Text
                style={[
                  styles.tabLabel,
                  activeTab === "friends" && styles.tabLabelActive,
                ]}
              >
                Friends
              </Text>
            </TouchableOpacity>
          </View>

          {/* Feed List */}
          {filteredFeed.map((item) => (
            <View key={item.id} style={styles.feedCard}>
              <View style={styles.feedHeader}>
                <View style={styles.avatarStack}>
                  <View style={[styles.avatar, styles.avatarPrimary]}>
                    <Text style={styles.avatarText}>{item.sender[0]}</Text>
                  </View>
                  <View style={[styles.avatar, styles.avatarSecondary]}>
                    <Text style={styles.avatarText}>{item.receiver[0]}</Text>
                  </View>
                </View>

                <View style={styles.paymentInfo}>
                  <View style={styles.partyRow}>
                    <Text style={styles.partyLabel}>FROM</Text>
                    <Text style={styles.partyName} numberOfLines={1}>
                      {item.sender}
                    </Text>
                  </View>
                  <View style={styles.partyRow}>
                    <Text style={styles.partyLabel}>TO</Text>
                    <Text style={styles.partyName} numberOfLines={1}>
                      {item.receiver}
                    </Text>
                  </View>
                  <Text style={styles.timestamp}>{item.timestamp}</Text>
                </View>

                <View style={styles.amountPill}>
                  <Text style={styles.amountText} numberOfLines={1}>
                    {item.amount}
                  </Text>
                </View>
              </View>

              <View style={styles.memoContainer}>
                <Text style={styles.memoLabel}>Memo</Text>
                <Text style={styles.memoText}>{item.description}</Text>
              </View>

              <View style={styles.actionsDivider} />

              <View style={styles.feedActions}>
                <TouchableOpacity
                  style={styles.actionItem}
                  onPress={() => handleLike(item.id)}
                  accessibilityRole="button"
                  accessibilityLabel={
                    item.hasLiked ? "Unlike payment" : "Like payment"
                  }
                  testID={`feed-like-${item.id}`}
                >
                  <Animated.View
                    style={{ transform: [{ scale: getScaleAnim(item.id) }] }}
                  >
                    <Ionicons
                      name={item.hasLiked ? "heart" : "heart-outline"}
                      size={20}
                      color={item.hasLiked ? "#EF4444" : "#666"}
                    />
                  </Animated.View>
                  <Text
                    style={[
                      styles.actionCount,
                      item.hasLiked && { color: "#EF4444" },
                    ]}
                  >
                    {item.likes}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.actionItem}
                  onPress={() => openComments(item)}
                  accessibilityRole="button"
                  accessibilityLabel="Open comments"
                  testID={`feed-comments-${item.id}`}
                >
                  <Ionicons name="chatbubble-outline" size={20} color="#666" />
                  <Text style={styles.actionCount}>{item.comments}</Text>
                </TouchableOpacity>

                <View style={{ flex: 1 }} />

                <Ionicons
                  name={
                    item.visibility === "PUBLIC"
                      ? "globe-outline"
                      : "people-outline"
                  }
                  size={16}
                  color="#999"
                />
              </View>
            </View>
          ))}
        </View>
      </ScrollView>

      {/* Earning Balance Modal */}
      <Modal
        visible={earningsModalVisible}
        transparent={true}
        animationType="none"
        onRequestClose={closeEarningsModal}
      >
        <View style={styles.earningsModalRoot}>
          <TouchableOpacity
            activeOpacity={1}
            style={StyleSheet.absoluteFill}
            onPress={closeEarningsModal}
          >
            <Animated.View
              style={[
                styles.earningsBackdrop,
                { opacity: earningsBackdropOpacity },
              ]}
            />
          </TouchableOpacity>

          <Animated.View
            style={[
              styles.earningsSheet,
              { transform: [{ translateY: earningsSheetTranslateY }] },
            ]}
          >
            <View style={styles.earningsGrabber} />
            <View style={styles.earningsHeader}>
              <Text style={styles.earningsTitle}>Earning Balance</Text>
              <TouchableOpacity onPress={closeEarningsModal}>
                <Ionicons name="close" size={22} color="#111827" />
              </TouchableOpacity>
            </View>

            {yieldStatus === "loading" ? (
              <>
                <View style={styles.earningsMetricCard}>
                  <SkeletonBlock style={styles.modalLabelSkeleton} />
                  <SkeletonBlock style={styles.modalValueSkeleton} />
                </View>
                <View style={styles.earningsMetricCard}>
                  <SkeletonBlock style={styles.modalLabelSkeleton} />
                  <SkeletonBlock style={styles.modalValueSkeleton} />
                </View>
                <SkeletonBlock style={styles.modalCopySkeleton} />
                <SkeletonBlock style={styles.modalCopySkeletonShort} />
              </>
            ) : yieldStatus === "error" ? (
              <View style={styles.yieldErrorCard}>
                <Text style={styles.yieldErrorTitle}>
                  Could not load details
                </Text>
                <Text style={styles.yieldErrorCopy}>
                  {yieldError} Check your connection and try again.
                </Text>
                <TouchableOpacity
                  style={styles.retryButton}
                  onPress={handleYieldRetry}
                >
                  <Ionicons name="refresh" size={16} color={COLORS.secondary} />
                  <Text style={styles.retryButtonText}>Retry</Text>
                </TouchableOpacity>
                {yieldRetryCount > 0 && (
                  <Text style={styles.retryMetaText}>
                    Retry attempts: {yieldRetryCount}
                  </Text>
                )}
              </View>
            ) : (
              <>
                <View style={styles.earningsMetricCard}>
                  <Text style={styles.earningsMetricLabel}>Current APY</Text>
                  <View style={styles.apyValueRow}>
                    <Text style={styles.earningsMetricValue}>
                      {yieldData?.apy ?? "0.00%"}
                    </Text>
                    <View style={styles.apyTrendBadge}>
                      <Ionicons name="trending-up" size={13} color="#16A34A" />
                      <Text style={styles.apyTrendText}>+0.12%</Text>
                    </View>
                  </View>
                  <Text style={styles.apyTrendSubtext}>vs. last month</Text>
                </View>

                <View style={styles.earningsMetricCard}>
                  <Text style={styles.earningsMetricLabel}>
                    Total Yield Earned
                  </Text>
                  <Text style={styles.earningsMetricValue}>
                    {totalYieldEarnedDisplay}
                  </Text>
                </View>

                <View
                  style={styles.earningsChartSection}
                  onLayout={(event: LayoutChangeEvent) =>
                    setChartWidth(event.nativeEvent.layout.width - 24)
                  }
                >
                  <View style={styles.earningsChartHeader}>
                    <Text style={styles.earningsChartTitle}>
                      Monthly earnings
                    </Text>
                    <Text style={styles.earningsChartMeta}>
                      {monthlyEarnings[selectedMonthIndex]?.month}:{" "}
                      {formatCurrency(
                        monthlyEarnings[selectedMonthIndex]?.amount ?? 0
                      )}
                    </Text>
                  </View>

                  <View style={styles.earningsChartCanvas}>
                    {earningsHistoryStatus === "loading" ? (
                      <Text style={styles.earningsHistoryMessage}>
                        Loading earnings history...
                      </Text>
                    ) : earningsHistoryStatus === "error" ? (
                      <Text style={styles.earningsHistoryMessage}>
                        Earnings history is unavailable.
                      </Text>
                    ) : earningsHistoryStatus === "success" &&
                      monthlyEarnings.every((item) => item.amount === 0) ? (
                      <Text style={styles.earningsHistoryMessage}>
                        No yield earnings recorded in the last 12 months.
                      </Text>
                    ) : chartGeometry ? (
                      <>
                        <Svg width={chartWidth} height={chartHeight}>
                          <Defs>
                            <LinearGradient
                              id="earningsGradient"
                              x1="0%"
                              y1="0%"
                              x2="0%"
                              y2="100%"
                            >
                              <Stop
                                offset="0%"
                                stopColor="#3D6B35"
                                stopOpacity={0.3}
                              />
                              <Stop
                                offset="100%"
                                stopColor="#3D6B35"
                                stopOpacity={0.02}
                              />
                            </LinearGradient>
                          </Defs>
                          <Path
                            d={chartGeometry.areaPath}
                            fill="url(#earningsGradient)"
                          />
                          <Path
                            d={chartGeometry.linePath}
                            stroke="#2F5A2E"
                            strokeWidth={3}
                            fill="none"
                          />
                          {chartGeometry.points.map((point, index) => {
                            const isActive = selectedMonthIndex === index;
                            return (
                              <Circle
                                key={point.month}
                                cx={point.x}
                                cy={point.y}
                                r={isActive ? 5 : 3.5}
                                fill={isActive ? "#0F3D16" : "#6E9E62"}
                              />
                            );
                          })}
                        </Svg>

                        <View style={styles.chartTouchOverlay}>
                          {chartGeometry.points.map((point, index) => (
                            <TouchableOpacity
                              key={`${point.month}-touch`}
                              style={[
                                styles.chartTouchPoint,
                                { left: point.x - 14, width: 28 },
                              ]}
                              onPress={() => setSelectedMonthIndex(index)}
                              activeOpacity={1}
                            />
                          ))}
                        </View>
                      </>
                    ) : null}
                  </View>

                  <View style={styles.earningsMonthRow}>
                    {monthlyEarnings.map((item, index) => {
                      const isVisibleLabel =
                        index % 2 === 0 || index === monthlyEarnings.length - 1;
                      const isSelected = selectedMonthIndex === index;
                      return (
                        <Text
                          key={`${item.month}-label`}
                          style={[
                            styles.earningsMonthLabel,
                            isSelected && styles.earningsMonthLabelActive,
                          ]}
                        >
                          {isVisibleLabel ? item.month : ""}
                        </Text>
                      );
                    })}
                  </View>
                </View>

                <View style={styles.autoYieldRow}>
                  <View style={styles.autoYieldTextWrap}>
                    <Text style={styles.autoYieldTitle}>
                      Auto-yield deposits
                    </Text>
                    <Text style={styles.autoYieldSubtitle}>
                      Automatically put idle balance to work
                    </Text>
                  </View>
                  <Switch
                    value={autoYieldEnabled}
                    onValueChange={handleAutoYieldToggle}
                    trackColor={{ false: "#E2E8F0", true: "#34D399" }}
                    thumbColor={COLORS.white}
                  />
                </View>

                {/* Compounding Growth Projection */}
                <View style={styles.compoundingSection}>
                  <Text style={styles.compoundingTitle}>
                    Compounding growth projection
                  </Text>
                  <Text style={styles.compoundingSubtitle}>
                    See how your earning balance could grow over time with compound interest at current APY
                  </Text>
                  
                  <View style={styles.compoundingGraph}>
                    {(() => {
                      const currentBalance = parseCurrencyAmount(yieldData?.totalYieldEarned ?? "₦0");
                      const apyValue = parseFloat(yieldData?.apy.replace("%", "") ?? "0") / 100;
                      const monthlyRate = apyValue / 12;
                      
                      const projectionMonths = [
                        { label: "3m", months: 3 },
                        { label: "6m", months: 6 },
                        { label: "9m", months: 9 },
                        { label: "12m", months: 12 },
                      ];
                      
                      const projections = projectionMonths.map((p) => {
                        const futureValue = currentBalance * Math.pow(1 + monthlyRate, p.months);
                        return { ...p, value: futureValue };
                      });
                      
                      const maxValue = Math.max(...projections.map((p) => p.value)) || 1;
                      
                      return (
                        <>
                          {projections.map((proj, idx) => {
                            const barHeight = (proj.value / maxValue) * 110;
                            return (
                              <View key={proj.label} style={styles.compoundingBar}>
                                <View style={styles.compoundingBarContainer}>
                                  <View
                                    style={[
                                      styles.compoundingBarFill,
                                      { height: barHeight },
                                    ]}
                                  />
                                </View>
                                <Text style={styles.compoundingBarLabel}>{proj.label}</Text>
                                <Text style={styles.compoundingBarValue}>
                                  {formatCurrency(proj.value)}
                                </Text>
                              </View>
                            );
                          })}
                        </>
                      );
                    })()}
                  </View>
                  
                  <View style={styles.compoundingMeta}>
                    <View style={styles.compoundingMetaRow}>
                      <Ionicons name="information-circle-outline" size={14} color="#6B7280" />
                      <Text style={styles.compoundingMetaText}>
                        Assuming current APY of {yieldData?.apy ?? "0%"} remains constant
                      </Text>
                    </View>
                  </View>
                </View>

                <Text style={styles.earningsInfoCopy}>
                  {yieldData?.explanation ||
                    "Idle balances are automatically swept into yield-earning vaults at competitive APYs with daily compounding interest while remaining instantly spendable."}
                </Text>

                <TouchableOpacity
                  style={styles.manageYieldButton}
                  onPress={() => {
                    closeEarningsModal();
                    router.push("/yield-transaction");
                  }}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel="Deposit or Withdraw Yield"
                  testID="manage-yield-button"
                >
                  <Ionicons
                    name="swap-horizontal"
                    size={18}
                    color={COLORS.secondary}
                    style={{ marginRight: 8 }}
                  />
                  <Text style={styles.manageYieldButtonText}>
                    Deposit / Withdraw Yield
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </Animated.View>
        </View>
      </Modal>

      {/* Auto-Earn Description Modal */}
      <Modal
        visible={autoEarnDescModalVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={closeAutoEarnDescModal}
        accessibilityViewIsModal={true}
      >
        <View style={styles.autoEarnModalOverlay}>
          <TouchableOpacity
            activeOpacity={1}
            style={StyleSheet.absoluteFill}
            onPress={closeAutoEarnDescModal}
            accessibilityLabel="Dismiss"
          />
          <View style={styles.autoEarnModalCard}>
            {/* Header */}
            <View style={styles.autoEarnModalHeader}>
              <View style={styles.autoEarnModalIconBadge}>
                <Ionicons name="flash" size={22} color="#16A34A" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.autoEarnModalTitle}>
                  Auto-Earn on Idle Funds
                </Text>
                <Text style={styles.autoEarnModalSubtitle}>
                  How it works
                </Text>
              </View>
              <TouchableOpacity
                onPress={closeAutoEarnDescModal}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel="Close"
                accessibilityRole="button"
              >
                <Ionicons name="close" size={22} color="#6B7280" />
              </TouchableOpacity>
            </View>

            {/* Divider */}
            <View style={styles.autoEarnModalDivider} />

            {/* Yield rules / description */}
            <View style={styles.autoEarnModalRulesList}>
              <View style={styles.autoEarnModalRule}>
                <View style={styles.autoEarnModalRuleIcon}>
                  <Ionicons name="swap-horizontal" size={16} color="#1A4B4A" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.autoEarnModalRuleTitle}>
                    Automatic sweeping
                  </Text>
                  <Text style={styles.autoEarnModalRuleDesc}>
                    Any idle balance in your Zaps wallet is automatically swept
                    into a yield vault at the end of each day, so your money
                    never sits still.
                  </Text>
                </View>
              </View>

              <View style={styles.autoEarnModalRule}>
                <View style={styles.autoEarnModalRuleIcon}>
                  <Ionicons name="trending-up" size={16} color="#1A4B4A" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.autoEarnModalRuleTitle}>
                    Competitive APY
                  </Text>
                  <Text style={styles.autoEarnModalRuleDesc}>
                    Funds earn yield at the current APY displayed on your
                    Earning Balance card. Rates are updated in real time based
                    on on-chain liquidity.
                  </Text>
                </View>
              </View>

              <View style={styles.autoEarnModalRule}>
                <View style={styles.autoEarnModalRuleIcon}>
                  <Ionicons name="lock-open-outline" size={16} color="#1A4B4A" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.autoEarnModalRuleTitle}>
                    Always accessible
                  </Text>
                  <Text style={styles.autoEarnModalRuleDesc}>
                    Your funds are never locked. When you send a payment or
                    withdraw, the required amount is swept back to your
                    available balance instantly.
                  </Text>
                </View>
              </View>

              <View style={styles.autoEarnModalRule}>
                <View style={styles.autoEarnModalRuleIcon}>
                  <Ionicons name="shield-checkmark" size={16} color="#1A4B4A" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.autoEarnModalRuleTitle}>
                    No DeFi knowledge required
                  </Text>
                  <Text style={styles.autoEarnModalRuleDesc}>
                    Everything is managed automatically. Simply toggle this
                    setting on and Zaps handles the rest — no wallets, seeds, or
                    protocols to manage manually.
                  </Text>
                </View>
              </View>
            </View>

            {/* Divider */}
            <View style={styles.autoEarnModalDivider} />

            {/* Current status + CTA */}
            <View style={styles.autoEarnModalFooter}>
              <View style={styles.autoEarnModalStatusRow}>
                <View
                  style={[
                    styles.autoEarnModalStatusDot,
                    { backgroundColor: autoYieldEnabled ? "#34D399" : "#CBD5E1" },
                  ]}
                />
                <Text style={styles.autoEarnModalStatusText}>
                  Auto-Earn is currently{" "}
                  <Text style={styles.autoEarnModalStatusBold}>
                    {autoYieldEnabled ? "ON" : "OFF"}
                  </Text>
                </Text>
              </View>
              <TouchableOpacity
                style={[
                  styles.autoEarnModalToggleBtn,
                  {
                    backgroundColor: autoYieldEnabled
                      ? "#FEE2E2"
                      : COLORS.primary,
                  },
                ]}
                onPress={() => {
                  void handleAutoYieldToggle(!autoYieldEnabled);
                  closeAutoEarnDescModal();
                }}
                disabled={autoEarnSyncing}
                accessibilityLabel={
                  autoYieldEnabled ? "Turn off Auto-Earn" : "Turn on Auto-Earn"
                }
                accessibilityRole="button"
              >
                <Text
                  style={[
                    styles.autoEarnModalToggleBtnText,
                    { color: autoYieldEnabled ? "#DC2626" : COLORS.secondary },
                  ]}
                >
                  {autoYieldEnabled ? "Turn Off Auto-Earn" : "Turn On Auto-Earn"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Comments bottom drawer (#885) — slide-up Modal */}
      <Modal
        visible={commentsModalVisible}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setCommentsModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setCommentsModalVisible(false)}
            accessibilityLabel="Dismiss comments"
          />
          <View style={styles.modalContent}>
            <View style={styles.commentsGrabber} />
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Comments</Text>
              <TouchableOpacity
                onPress={() => setCommentsModalVisible(false)}
                accessibilityRole="button"
                accessibilityLabel="Close comments"
              >
                <Ionicons name="close" size={24} color="#000" />
              </TouchableOpacity>
            </View>

            <FlatList<Comment>
              data={commentsList}
              keyExtractor={(item: Comment) => item.id}
              contentContainerStyle={{ paddingVertical: 12, flexGrow: 1 }}
              ListEmptyComponent={
                <Text style={styles.commentsEmpty}>
                  Be the first to comment
                </Text>
              }
              renderItem={({ item }: { item: Comment }) => (
                <View style={styles.commentItem}>
                  <View style={styles.commentAvatar}>
                    <Text style={styles.avatarText}>{item.user[0]}</Text>
                  </View>
                  <View style={styles.commentDetails}>
                    <View style={styles.commentMeta}>
                      <Text style={styles.commentUser}>{item.user}</Text>
                      <Text style={styles.commentTime}>{item.time}</Text>
                    </View>
                    <Text style={styles.commentText}>{item.text}</Text>
                  </View>
                </View>
              )}
            />

            <View style={styles.inputContainer}>
              <TextInput
                style={styles.commentInput}
                placeholder="Write a comment..."
                value={commentText}
                onChangeText={setCommentText}
                returnKeyType="send"
                onSubmitEditing={() => {
                  void submitComment();
                }}
                accessibilityLabel="Comment input"
                testID="comment-input"
              />
              <TouchableOpacity
                style={styles.sendBtn}
                onPress={() => {
                  void submitComment();
                }}
                accessibilityRole="button"
                accessibilityLabel="Send comment"
                testID="comment-send"
              >
                <Ionicons name="send" size={20} color={COLORS.primary} />
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#FDFDFD",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#F0F0F0",
  },
  logo: {
    fontSize: 28,
    fontFamily: "Anton_400Regular",
    letterSpacing: 1.5,
    color: COLORS.primary,
    textTransform: "lowercase",
  },
  headerIcons: {
    flexDirection: "row",
    gap: 12,
  },
  headerBtn: {
    padding: 6,
    borderRadius: 20,
    backgroundColor: "#F5F5F5",
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 32,
    paddingTop: 12,
  },
  balanceCard: {
    backgroundColor: COLORS.white,
    borderRadius: 24,
    padding: 20,
    borderWidth: 1,
    borderColor: "#EAEAEA",
    marginBottom: 20,
    gap: 14,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.03,
    shadowRadius: 10,
    elevation: 2,
  },
  notifPromptCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    backgroundColor: COLORS.white,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    padding: 14,
    marginBottom: 16,
    gap: 12,
  },
  notifPromptIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#F0FDF4",
    justifyContent: "center",
    alignItems: "center",
  },
  notifPromptTextWrap: {
    flex: 1,
  },
  notifPromptTitle: {
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: "#111827",
  },
  notifPromptSubtitle: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
    marginTop: 2,
  },
  notifPromptActions: {
    flexDirection: "row",
    marginTop: 10,
    gap: 10,
  },
  notifPromptDismissBtn: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: "#F5F5F5",
  },
  notifPromptDismissText: {
    fontSize: 13,
    fontFamily: "Outfit_600SemiBold",
    color: "#6B7280",
  },
  notifPromptEnableBtn: {
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 14,
    backgroundColor: COLORS.primary,
  },
  notifPromptEnableText: {
    fontSize: 13,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.secondary,
  },
  balanceSection: {
    marginBottom: 0,
  },
  balanceSplit: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 16,
  },
  balancePanel: {
    borderRadius: 18,
    paddingVertical: 14,
    paddingHorizontal: 14,
    minHeight: 92,
    justifyContent: "space-between",
  },
  availablePanel: {
    flex: 1.2,
    backgroundColor: COLORS.primary,
  },
  earningPanel: {
    flex: 1,
    backgroundColor: "#E4F7EA",
  },
  balanceLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  availableLabel: {
    fontSize: 13,
    fontFamily: "Outfit_500Medium",
    color: "#A9D8CF",
  },
  balanceAmount: {
    fontSize: 32,
    lineHeight: 38,
    fontFamily: "Outfit_700Bold",
    color: COLORS.primary,
    flexShrink: 1,
  },
  earningBalanceSection: {
    backgroundColor: "#F3FBF4",
    borderRadius: 16,
    padding: 16,
    marginBottom: 0,
    borderWidth: 1,
    borderColor: "#DDEFE1",
  },
  earningBalanceGlow: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: "#34D399",
    shadowColor: "#34D399",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.55,
    shadowRadius: 12,
    elevation: 5,
  },
  earningBalanceHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 8,
  },
  earningDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#2E7D32",
    marginRight: 8,
  },
  earningRowLabel: {
    fontSize: 13,
    fontFamily: "Outfit_500Medium",
    color: "#456047",
  },
  earningBalanceAmount: {
    fontSize: 26,
    lineHeight: 32,
    fontFamily: "Outfit_700Bold",
    color: "#2E7D32",
    flexShrink: 1,
  },
  quickActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 2,
  },
  payRequestButton: {
    backgroundColor: COLORS.primary,
    borderRadius: 18,
    paddingVertical: 14,
    paddingHorizontal: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 4,
  },
  payRequestButtonText: {
    color: COLORS.secondary,
    fontSize: 16,
    fontFamily: "Outfit_700Bold",
  },
  payRequestIcon: {
    marginRight: 8,
  },
  actionBtn: {
    flex: 1,
    height: 48,
    borderRadius: 24,
    justifyContent: "center",
    alignItems: "center",
    flexDirection: "row",
    paddingHorizontal: 10,
  },
  payBtn: {
    flex: 1.5,
    backgroundColor: COLORS.primary,
  },
  payBtnText: {
    color: COLORS.secondary,
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
  },
  receiveBtn: {
    backgroundColor: "#F5F5F5",
    borderWidth: 1,
    borderColor: "#E0E0E0",
  },
  receiveBtnText: {
    color: COLORS.primary,
    fontSize: 13,
    fontFamily: "Outfit_600SemiBold",
  },
  fundBtn: {
    backgroundColor: "#F5F5F5",
    borderWidth: 1,
    borderColor: "#E0E0E0",
  },
  fundBtnText: {
    color: COLORS.primary,
    fontSize: 13,
    fontFamily: "Outfit_600SemiBold",
  },
  feedContainer: {
    marginTop: 16,
  },
  feedSectionTitle: {
    fontSize: 18,
    fontFamily: "Outfit_700Bold",
    color: "#111827",
    marginBottom: 14,
  },
  earningCardWrapper: {
    position: "relative",
    marginBottom: 8,
  },
  earningGlow: {
    position: "absolute",
    top: -8,
    left: -8,
    right: -8,
    bottom: -8,
    borderRadius: 30,
    backgroundColor: "#2F7655",
    shadowColor: "#2F7655",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.7,
    shadowRadius: 22,
    elevation: 8,
  },
  earningOuterGlow: {
    top: -18,
    left: -18,
    right: -18,
    bottom: -18,
    borderRadius: 40,
    shadowRadius: 36,
    elevation: 4,
  },
  earningBalanceCard: {
    backgroundColor: "#0E3328",
    borderRadius: 22,
    paddingVertical: 18,
    paddingHorizontal: 18,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    shadowColor: "#0E3328",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 3,
  },
  autoEarnCard: {
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 20,
    paddingVertical: 14,
    paddingHorizontal: 14,
    marginTop: 14,
    marginBottom: 6,
  },
  autoEarnHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  autoEarnIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#F0FDF4",
    justifyContent: "center",
    alignItems: "center",
  },
  autoEarnTitleWrap: {
    flex: 1,
  },
  autoEarnTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  autoEarnCardTitle: {
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: "#111827",
  },
  autoEarnCardSubtitle: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
    marginTop: 2,
  },
  autoEarnTooltip: {
    marginTop: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: "#F0FDF4",
    borderWidth: 1,
    borderColor: "#BBF7D0",
    flexDirection: "row",
    alignItems: "center",
  },
  autoEarnTooltipText: {
    fontSize: 12,
    fontFamily: "Outfit_500Medium",
    color: "#166534",
  },
  autoEarnSyncingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#F1F5F9",
  },
  autoEarnSyncingText: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#64748B",
  },
  // Auto-Earn Description Modal
  autoEarnModalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 20,
  },
  autoEarnModalCard: {
    backgroundColor: COLORS.white,
    borderRadius: 24,
    width: "100%",
    paddingVertical: 20,
    paddingHorizontal: 20,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.15,
    shadowRadius: 32,
    elevation: 10,
  },
  autoEarnModalHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 14,
  },
  autoEarnModalIconBadge: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#F0FDF4",
    justifyContent: "center",
    alignItems: "center",
  },
  autoEarnModalTitle: {
    fontSize: 16,
    fontFamily: "Outfit_700Bold",
    color: "#111827",
    lineHeight: 20,
  },
  autoEarnModalSubtitle: {
    fontSize: 13,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
    marginTop: 2,
  },
  autoEarnModalDivider: {
    height: 1,
    backgroundColor: "#F1F5F9",
    marginVertical: 14,
  },
  autoEarnModalRulesList: {
    gap: 14,
  },
  autoEarnModalRule: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  autoEarnModalRuleIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "#F0FDF4",
    justifyContent: "center",
    alignItems: "center",
    flexShrink: 0,
    marginTop: 1,
  },
  autoEarnModalRuleTitle: {
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: "#111827",
    marginBottom: 3,
  },
  autoEarnModalRuleDesc: {
    fontSize: 13,
    fontFamily: "Outfit_400Regular",
    color: "#475569",
    lineHeight: 19,
  },
  autoEarnModalFooter: {
    gap: 12,
  },
  autoEarnModalStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  autoEarnModalStatusDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  autoEarnModalStatusText: {
    fontSize: 14,
    fontFamily: "Outfit_500Medium",
    color: "#374151",
  },
  autoEarnModalStatusBold: {
    fontFamily: "Outfit_700Bold",
    color: "#111827",
  },
  autoEarnModalToggleBtn: {
    borderRadius: 16,
    paddingVertical: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  autoEarnModalToggleBtnText: {
    fontSize: 15,
    fontFamily: "Outfit_700Bold",
  },
  earningContent: {
    flex: 1,
    marginRight: 12,
  },
  earningLabel: {
    fontSize: 13,
    fontFamily: "Outfit_500Medium",
    color: "#B5D9C5",
    marginBottom: 6,
  },
  earningAmount: {
    fontSize: 24,
    fontFamily: "Outfit_700Bold",
    color: COLORS.white,
    marginBottom: 8,
  },
  earningHint: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#9FD9B5",
  },
  earningStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 8,
  },
  earningStatusActive: {
    backgroundColor: "rgba(167, 243, 192, 0.13)",
  },
  earningStatusInactive: {
    backgroundColor: "rgba(255, 255, 255, 0.08)",
  },
  earningStatusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: "#34D399",
    marginRight: 7,
  },
  earningStatusText: {
    fontSize: 12,
    fontFamily: "Outfit_500Medium",
    color: "#D7F0DF",
  },
  earningStatusDotInactive: {
    backgroundColor: "#A5B4AC",
  },
  earningStatusTextInactive: {
    color: "#C3CEC8",
  },
  earningHint: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#9EB9AA",
  },
  earningErrorText: {
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: "#FBBF24",
    marginBottom: 6,
  },
  retryChip: {
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 14,
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 5,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#F8FAFC",
  },
  retryChipText: {
    fontSize: 12,
    color: COLORS.primary,
    fontFamily: "Outfit_600SemiBold",
  },
  earningIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(167, 243, 192, 0.1)",
    justifyContent: "center",
    alignItems: "center",
  },
  earningsModalRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  earningsBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.38)",
  },
  earningsSheet: {
    backgroundColor: COLORS.white,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 34,
    gap: 12,
  },
  earningsGrabber: {
    alignSelf: "center",
    width: 42,
    height: 4,
    borderRadius: 999,
    backgroundColor: "#E2E8F0",
    marginBottom: 6,
  },
  earningsHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 4,
  },
  earningsTitle: {
    fontSize: 19,
    fontFamily: "Outfit_700Bold",
    color: COLORS.primary,
  },
  earningsMetricCard: {
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 14,
    backgroundColor: "#FAFAFA",
  },
  earningsMetricLabel: {
    fontSize: 12,
    fontFamily: "Outfit_500Medium",
    color: "#6B7280",
    marginBottom: 4,
  },
  earningsMetricValue: {
    fontSize: 22,
    fontFamily: "Outfit_700Bold",
    color: "#111827",
  },
  apyValueRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  apyTrendBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: "#DCFCE7",
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  apyTrendText: {
    fontSize: 11,
    fontFamily: "Outfit_600SemiBold",
    color: "#16A34A",
  },
  apyTrendSubtext: {
    fontSize: 11,
    fontFamily: "Outfit_400Regular",
    color: "#9CA3AF",
    marginTop: 2,
  },
  autoYieldRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 14,
    backgroundColor: "#FAFAFA",
  },
  autoYieldTextWrap: {
    flex: 1,
    marginRight: 12,
  },
  autoYieldTitle: {
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: "#111827",
    marginBottom: 2,
  },
  autoYieldSubtitle: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
  },
  earningsInfoCopy: {
    fontSize: 13,
    lineHeight: 20,
    color: "#475569",
    fontFamily: "Outfit_400Regular",
    marginBottom: 16,
  },
  manageYieldButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.primary,
    borderRadius: 24,
    height: 48,
    width: "100%",
  },
  manageYieldButtonText: {
    fontSize: 14,
    fontFamily: "Outfit_700Bold",
    color: COLORS.secondary,
  },
  earningsChartSection: {
    backgroundColor: "#F9FCF8",
    borderWidth: 1,
    borderColor: "#E2EDDF",
    borderRadius: 16,
    padding: 12,
  },
  earningsChartHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  earningsChartTitle: {
    fontSize: 13,
    fontFamily: "Outfit_600SemiBold",
    color: "#446248",
    textTransform: "uppercase",
    letterSpacing: 0.8,
  },
  earningsChartMeta: {
    fontSize: 12,
    fontFamily: "Outfit_600SemiBold",
    color: "#1F3C1E",
  },
  earningsChartCanvas: {
    height: 170,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "#F2F9F0",
  },
  earningsHistoryMessage: {
    alignSelf: "center",
    color: "#64748B",
    fontFamily: "Outfit_400Regular",
    fontSize: 13,
    textAlign: "center",
  },
  chartTouchOverlay: {
    ...StyleSheet.absoluteFillObject,
  },
  chartTouchPoint: {
    position: "absolute",
    top: 0,
    bottom: 0,
  },
  earningsMonthRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 8,
  },
  earningsMonthLabel: {
    flex: 1,
    fontSize: 11,
    color: "#779074",
    fontFamily: "Outfit_500Medium",
    textAlign: "center",
  },
  earningsMonthLabelActive: {
    color: "#0F3D16",
    fontFamily: "Outfit_700Bold",
  },
  yieldErrorCard: {
    borderWidth: 1,
    borderColor: "#F5D0C5",
    backgroundColor: "#FFF7F5",
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  yieldErrorTitle: {
    fontSize: 15,
    fontFamily: "Outfit_700Bold",
    color: "#9A3412",
    marginBottom: 4,
  },
  yieldErrorCopy: {
    fontSize: 13,
    lineHeight: 19,
    fontFamily: "Outfit_400Regular",
    color: "#7C2D12",
    marginBottom: 12,
  },
  retryButton: {
    backgroundColor: COLORS.primary,
    borderRadius: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  retryButtonText: {
    color: COLORS.secondary,
    fontSize: 14,
    fontFamily: "Outfit_700Bold",
  },
  retryMetaText: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#92400E",
    marginTop: 10,
  },
  skeletonBase: {
    backgroundColor: "#DDE6D9",
    borderRadius: 10,
    overflow: "hidden",
  },
  skeletonShimmer: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: "45%",
    backgroundColor: "rgba(255,255,255,0.5)",
  },
  earningLabelSkeleton: {
    height: 13,
    width: "42%",
    marginBottom: 10,
  },
  earningAmountSkeleton: {
    height: 30,
    width: "58%",
    marginBottom: 8,
  },
  earningHintSkeleton: {
    height: 13,
    width: "64%",
  },
  modalLabelSkeleton: {
    height: 12,
    width: "34%",
    marginBottom: 8,
  },
  modalValueSkeleton: {
    height: 26,
    width: "56%",
  },
  modalCopySkeleton: {
    height: 14,
    width: "100%",
    marginTop: 4,
  },
  modalCopySkeletonShort: {
    height: 14,
    width: "78%",
  },
  tabBar: {
    flexDirection: "row",
    backgroundColor: "#EDEDED",
    borderRadius: 14,
    padding: 4,
    marginBottom: 20,
  },
  tabItem: {
    flex: 1,
    paddingVertical: 10,
    alignItems: "center",
    borderRadius: 10,
  },
  tabItemActive: {
    // Dark green active state (#882)
    backgroundColor: COLORS.primary,
    shadowColor: COLORS.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 2,
  },
  tabLabel: {
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: "#7A8A7A",
  },
  tabLabelActive: {
    color: "#FFFFFF",
    fontFamily: "Outfit_700Bold",
  },
  feedCard: {
    backgroundColor: COLORS.white,
    borderRadius: 20,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: "#ECECEC",
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 3,
  },
  feedHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginBottom: 12,
  },
  avatarStack: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  avatarStack: {
    flexDirection: "row",
    alignItems: "center",
    marginRight: 12,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 2,
    borderColor: COLORS.white,
  },
  avatarPrimary: {
    backgroundColor: "#E2F0D9",
    marginRight: -8,
    zIndex: 2,
  },
  avatarSecondary: {
    backgroundColor: "#FCEEDC",
    zIndex: 1,
  },
  avatarText: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 16,
  },
  paymentInfo: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  partyRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 6,
  },
  partyLabel: {
    width: 31,
    fontSize: 9,
    fontFamily: "Outfit_700Bold",
    color: "#94A3B8",
  },
  partyName: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    lineHeight: 18,
    fontFamily: "Outfit_700Bold",
    color: "#17211D",
  },
  amountPill: {
    backgroundColor: "#F2F9F0",
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: "#DDF2DD",
    alignSelf: "center",
    marginLeft: 8,
    maxWidth: 112,
  },
  amountText: {
    fontSize: 12,
    fontFamily: "Outfit_700Bold",
    color: "#2E7D32",
  },
  timestamp: {
    fontSize: 11,
    color: "#94A3B8",
    marginTop: 4,
  },
  memoContainer: {
    backgroundColor: "#F4F6F8",
    borderColor: "#E7EBEF",
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
  },
  memoLabel: {
    fontSize: 11,
    color: "#64748B",
    fontFamily: "Outfit_600SemiBold",
    textTransform: "uppercase",
    letterSpacing: 0.8,
    marginBottom: 2,
  },
  memoText: {
    fontSize: 14,
    color: "#334155",
    fontFamily: "Outfit_400Regular",
    lineHeight: 19,
  },
  actionsDivider: {
    height: 1,
    backgroundColor: "#F5F5F5",
    marginVertical: 12,
  },
  feedActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  actionItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  actionCount: {
    fontSize: 13,
    color: "#666",
    fontFamily: "Outfit_500Medium",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.4)",
    justifyContent: "flex-end",
  },
  modalContent: {
    backgroundColor: COLORS.white,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingBottom: 40,
    paddingTop: 12,
    maxHeight: "75%",
  },
  commentsGrabber: {
    alignSelf: "center",
    width: 42,
    height: 4,
    borderRadius: 999,
    backgroundColor: "#E2E8F0",
    marginBottom: 10,
  },
  commentsEmpty: {
    textAlign: "center",
    color: "#94A3B8",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    paddingVertical: 28,
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#F0F0F0",
  },
  modalTitle: {
    fontSize: 18,
    fontFamily: "Outfit_700Bold",
    color: COLORS.primary,
  },
  commentItem: {
    flexDirection: "row",
    marginBottom: 16,
  },
  commentAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "#F0F0F0",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 10,
  },
  commentDetails: {
    flex: 1,
    backgroundColor: "#F5F5F5",
    padding: 10,
    borderRadius: 12,
  },
  commentMeta: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  commentUser: {
    fontSize: 13,
    fontFamily: "Outfit_700Bold",
    color: "#222",
  },
  commentTime: {
    fontSize: 11,
    color: "#999",
  },
  commentText: {
    fontSize: 13,
    color: "#444",
    fontFamily: "Outfit_400Regular",
  },
  inputContainer: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#E0E0E0",
    borderRadius: 24,
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 4,
    marginTop: 12,
  },
  commentInput: {
    flex: 1,
    height: 40,
    fontSize: 14,
    fontFamily: "Outfit_400Regular",
  },
  sendBtn: {
    padding: 8,
  },
  // Compounding graph section
  compoundingSection: {
    marginTop: 20,
    marginBottom: 4,
    backgroundColor: "#F8FFF8",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E4F2E5",
  },
  compoundingTitle: {
    fontSize: 14,
    fontFamily: "Outfit_700Bold",
    color: "#111827",
    marginBottom: 4,
  },
  compoundingSubtitle: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
    marginBottom: 16,
    lineHeight: 17,
  },
  compoundingGraph: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-around",
    height: 140,
    paddingTop: 8,
  },
  compoundingBar: {
    flex: 1,
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 4,
  },
  compoundingBarContainer: {
    width: 36,
    height: 110,
    justifyContent: "flex-end",
    borderRadius: 6,
    overflow: "hidden",
    backgroundColor: "#E8F5E9",
  },
  compoundingBarFill: {
    width: "100%",
    backgroundColor: "#2E7D32",
    borderRadius: 6,
  },
  compoundingBarLabel: {
    fontSize: 11,
    fontFamily: "Outfit_600SemiBold",
    color: "#374151",
    marginTop: 2,
  },
  compoundingBarValue: {
    fontSize: 9,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
    textAlign: "center",
  },
  compoundingMeta: {
    marginTop: 12,
  },
  compoundingMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  compoundingMetaText: {
    fontSize: 11,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
    flex: 1,
  },
});
