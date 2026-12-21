import { Stack } from "expo-router";

export default function CircleLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animationEnabled: true,
      }}
    >
      <Stack.Screen
        name="[id]"
        options={{
          title: "Circle Details",
        }}
      />
      <Stack.Screen
        name="activity"
        options={{
          title: "Circle Activity",
          presentation: "modal",
        }}
      />
      <Stack.Screen
        name="contribute"
        options={{
          title: "Contribute",
          presentation: "modal",
        }}
      />
      <Stack.Screen
        name="rules"
        options={{
          title: "Contribution Rules",
        }}
      />
      <Stack.Screen
        name="settings"
        options={{
          title: "Circle Settings",
        }}
      />
      <Stack.Screen
        name="admin"
        options={{
          title: "Admin Controls",
        }}
      />
      <Stack.Screen
        name="membership-requests"
        options={{
          title: "Membership Requests",
        }}
      />
      <Stack.Screen
        name="members"
        options={{
          title: "Members",
        }}
      />
      <Stack.Screen
        name="members/[address]"
        options={{
          title: "Member Profile",
        }}
      />
      <Stack.Screen
        name="invite"
        options={{
          title: "Invite Members",
        }}
      />
      <Stack.Screen
        name="payout-request"
        options={{
          title: "Request Payout",
        }}
      />
      <Stack.Screen
        name="payout-history"
        options={{
          title: "Payout History",
        }}
      />
    </Stack>
  );
}
