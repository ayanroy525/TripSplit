package com.tripsplit.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Exact-integer-paisa balance calculation, ported from src/utils/calculations.ts.
 * The API stores raw expenses/payments; balances are always computed on device.
 */
final class Balances {

    static final class Txn {
        final String from;
        final String to;
        final long amountCents;

        Txn(String from, String to, long amountCents) {
            this.from = from;
            this.to = to;
            this.amountCents = amountCents;
        }
    }

    private Balances() {
    }

    static long cents(Object raw) {
        try {
            if (raw instanceof Number) return Math.round(((Number) raw).doubleValue() * 100);
            if (raw instanceof String && !((String) raw).trim().isEmpty()) {
                return Math.round(Double.parseDouble((String) raw) * 100);
            }
        } catch (Exception ignored) {
        }
        return 0;
    }

    private static long cents(JSONObject object, String key) {
        return object == null ? 0 : cents(object.opt(key));
    }

    /** canonical member id -> net balance in paisa (positive = owed to them). */
    static Map<String, Long> netCents(JSONObject trip) {
        Map<String, Long> net = new LinkedHashMap<>();
        Map<String, String> alias = new HashMap<>();
        JSONArray members = trip == null ? null : trip.optJSONArray("members");
        if (members != null) {
            for (int i = 0; i < members.length(); i++) {
                JSONObject member = members.optJSONObject(i);
                if (member == null) continue;
                String id = member.optString("id", "");
                if (id.isEmpty()) continue;
                net.put(id, 0L);
                alias.put(id, id);
                String userId = member.optString("userId", member.optString("user_id", ""));
                if (!userId.isEmpty()) alias.put(userId, id);
                String email = member.optString("email", "");
                if (!email.isEmpty()) alias.put(email.toLowerCase(Locale.US), id);
            }
        }

        JSONArray expenses = trip == null ? null : trip.optJSONArray("expenses");
        if (expenses != null) {
            for (int i = 0; i < expenses.length(); i++) {
                JSONObject expense = expenses.optJSONObject(i);
                if (expense == null || expense.optBoolean("deleted", false)) continue;
                long amount = cents(expense, "amount");

                JSONObject payers = expense.optJSONObject("payers");
                if (payers != null && payers.length() > 0) {
                    Iterator<String> keys = payers.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        String canonical = alias.getOrDefault(key, key);
                        if (!net.containsKey(canonical)) net.put(canonical, 0L);
                        net.put(canonical, net.get(canonical) + cents(payers, key));
                    }
                } else {
                    String paidBy = expense.optString("paidBy", expense.optString("paid_by", ""));
                    String canonical = alias.getOrDefault(paidBy, paidBy);
                    if (!net.containsKey(canonical)) net.put(canonical, 0L);
                    net.put(canonical, net.get(canonical) + amount);
                }

                JSONObject splits = expense.optJSONObject("splits");
                if (splits != null) {
                    Iterator<String> keys = splits.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        String canonical = alias.getOrDefault(key, key);
                        if (!net.containsKey(canonical)) net.put(canonical, 0L);
                        net.put(canonical, net.get(canonical) - cents(splits, key));
                    }
                }
            }
        }

        JSONArray payments = trip == null ? null : trip.optJSONArray("payments");
        if (payments != null) {
            for (int i = 0; i < payments.length(); i++) {
                JSONObject payment = payments.optJSONObject(i);
                if (payment == null) continue;
                String status = payment.optString("status", "").toLowerCase(Locale.US);
                if (!status.equals("paid") && !status.equals("confirmed")
                        && !status.equals("completed") && !status.equals("settled")) {
                    continue;
                }
                long amount = cents(payment, "amount");
                String from = payment.optString("from",
                        payment.optString("from_member_id", payment.optString("fromUserId", "")));
                String to = payment.optString("to",
                        payment.optString("to_member_id", payment.optString("toUserId", "")));
                String fromId = alias.getOrDefault(from, from);
                String toId = alias.getOrDefault(to, to);
                if (!net.containsKey(fromId)) net.put(fromId, 0L);
                if (!net.containsKey(toId)) net.put(toId, 0L);
                net.put(fromId, net.get(fromId) + amount);
                net.put(toId, net.get(toId) - amount);
            }
        }
        return net;
    }

    /** Greedy min-cash-flow settlement plan, one paisa tolerance. */
    static List<Txn> simplify(Map<String, Long> net, JSONArray members) {
        Map<String, Long> unique = new LinkedHashMap<>();
        if (members != null && members.length() > 0) {
            for (int i = 0; i < members.length(); i++) {
                JSONObject member = members.optJSONObject(i);
                if (member == null) continue;
                String id = member.optString("id", "");
                if (id.isEmpty() || unique.containsKey(id)) continue;
                Long value = net.get(id);
                if (value == null) {
                    String userId = member.optString("userId", member.optString("user_id", ""));
                    value = net.get(userId);
                }
                unique.put(id, value == null ? 0L : value);
            }
        } else {
            unique.putAll(net);
        }

        List<long[]> debtors = new ArrayList<>();
        List<String> debtorIds = new ArrayList<>();
        List<long[]> creditors = new ArrayList<>();
        List<String> creditorIds = new ArrayList<>();
        for (Map.Entry<String, Long> entry : unique.entrySet()) {
            long value = entry.getValue();
            if (value < -1) {
                debtors.add(new long[]{-value});
                debtorIds.add(entry.getKey());
            } else if (value > 1) {
                creditors.add(new long[]{value});
                creditorIds.add(entry.getKey());
            }
        }
        creditors.sort((a, b) -> Long.compare(b[0], a[0]));

        List<Txn> result = new ArrayList<>();
        int i = 0;
        int j = 0;
        while (i < debtors.size() && j < creditors.size()) {
            long pay = Math.min(debtors.get(i)[0], creditors.get(j)[0]);
            if (pay > 0) {
                result.add(new Txn(debtorIds.get(i), creditorIds.get(j), pay));
            }
            debtors.get(i)[0] -= pay;
            creditors.get(j)[0] -= pay;
            if (debtors.get(i)[0] <= 0) i++;
            if (creditors.get(j)[0] <= 0) j++;
        }
        return result;
    }

    static String memberName(JSONArray members, String id) {
        if (members != null) {
            for (int i = 0; i < members.length(); i++) {
                JSONObject member = members.optJSONObject(i);
                if (member == null) continue;
                if (id.equals(member.optString("id"))
                        || id.equals(member.optString("userId", member.optString("user_id", "")))) {
                    return member.optString("name", id);
                }
            }
        }
        return id;
    }

    static String money(long cents, String currency) {
        String symbol;
        switch ((currency == null || currency.isEmpty() ? "INR" : currency).toUpperCase(Locale.US)) {
            case "USD": symbol = "$"; break;
            case "EUR": symbol = "€"; break;
            case "GBP": symbol = "£"; break;
            case "JPY": symbol = "¥"; break;
            default: symbol = "₹"; break;
        }
        return symbol + String.format(Locale.US, "%,.2f", cents / 100.0);
    }
}
