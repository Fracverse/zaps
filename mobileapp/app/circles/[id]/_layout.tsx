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
    </Stack>
  );
}
