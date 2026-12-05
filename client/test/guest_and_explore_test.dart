import 'package:bayaaz/models/kalaam_model.dart';
import 'package:bayaaz/providers/auth_provider.dart';
import 'package:bayaaz/screens/explore_screen.dart';
import 'package:bayaaz/widgets/login_prompt.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

IndexKalaam k(String id, String cat, {List<String> reciters = const [], List<String> shayars = const []}) =>
    IndexKalaam(
      id,
      'Title $id',
      cat,
      null,
      [for (final s in shayars) KalaamPerson(name: s, slug: s.toLowerCase().replaceAll(' ', '-'))],
      [for (final r in reciters) KalaamPerson(name: r, slug: r.toLowerCase().replaceAll(' ', '-'))],
    );

/// A page with a button that runs requireAccount, plus a fake /login route
/// that shows which tab it was opened on.
Widget harness(AuthProvider auth, void Function(bool allowed) onResult) => ChangeNotifierProvider.value(
      value: auth,
      child: MaterialApp(
        routes: {
          '/login': (ctx) {
            final args = ModalRoute.of(ctx)!.settings.arguments as Map?;
            return Scaffold(body: Text('LOGIN register=${args?['register']}'));
          },
        },
        home: Builder(
          builder: (ctx) => Scaffold(
            body: Center(
              child: ElevatedButton(
                onPressed: () => onResult(requireAccount(ctx, title: 'Sign in to save', message: 'msg')),
                child: const Text('Save'),
              ),
            ),
          ),
        ),
      ),
    );

void main() {
  group('peopleInCategory', () {
    test('groups reciters and shayars once per kalaam, most kalaams first', () {
      final index = [
        k('1', 'nauha', reciters: ['Nadeem Sarwar'], shayars: ['Rehan Azmi']),
        k('2', 'nauha', reciters: ['Nadeem Sarwar'], shayars: ['Nadeem Sarwar']),
        k('3', 'nauha', reciters: ['Mir Hasan Mir']),
        k('4', 'qasida', reciters: ['Mir Hasan Mir']),
      ];
      final people = peopleInCategory(index, 'nauha');
      expect(people.map((p) => p.name).toList(), ['Nadeem Sarwar', 'Mir Hasan Mir', 'Rehan Azmi']);
      final nadeem = people.first;
      expect(nadeem.count, 2); // reciter + shayar on kalaam 2 counts once
      expect(nadeem.isReciter && nadeem.isShayar, isTrue);
      expect(people[1].count, 1); // the qasida isn't counted under nauha
      expect(peopleInCategory(index, 'marsiya'), isEmpty);
    });
  });

  group('guest mode', () {
    setUp(() => SharedPreferences.setMockInitialValues({}));

    test('continue as guest persists and signing out clears it', () async {
      final auth = AuthProvider();
      expect(auth.canEnterApp, isFalse);
      await auth.continueAsGuest();
      expect(auth.isGuest, isTrue);
      expect(auth.canEnterApp, isTrue);

      final restored = AuthProvider();
      await restored.tryAutoLogin();
      expect(restored.isGuest, isTrue, reason: 'guest choice survives a restart');

      await restored.signOut();
      final after = AuthProvider();
      await after.tryAutoLogin();
      expect(after.canEnterApp, isFalse);
    });

    testWidgets('guest tapping Save gets the sign-in popup, which opens login', (tester) async {
      final auth = AuthProvider();
      await auth.continueAsGuest();
      bool? allowed;
      await tester.pumpWidget(harness(auth, (a) => allowed = a));

      await tester.tap(find.text('Save'));
      await tester.pumpAndSettle();
      expect(allowed, isFalse);
      expect(find.text('Sign in to save'), findsOneWidget);
      expect(find.text('Sign in'), findsOneWidget);
      expect(find.text('Create a free account'), findsOneWidget);
      expect(find.text('Not now'), findsOneWidget);

      await tester.tap(find.text('Not now'));
      await tester.pumpAndSettle();
      expect(find.text('Sign in to save'), findsNothing);

      await tester.tap(find.text('Save'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Create a free account'));
      await tester.pumpAndSettle();
      expect(find.text('LOGIN register=true'), findsOneWidget);
    });

    testWidgets('signed-in user is not prompted', (tester) async {
      SharedPreferences.setMockInitialValues({
        'token': 't',
        'user': '{"id":"u1","name":"Test","email":"t@example.com","role":"user"}',
      });
      final auth = AuthProvider();
      await auth.tryAutoLogin();
      bool? allowed;
      await tester.pumpWidget(harness(auth, (a) => allowed = a));
      await tester.tap(find.text('Save'));
      await tester.pumpAndSettle();
      expect(allowed, isTrue);
      expect(find.text('Sign in to save'), findsNothing);
    });
  });
}
