import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../providers/auth_provider.dart';

const _kTeal = Color(0xFF234547);

/// Guests can read, like and practise; saving and groups need an account.
/// Returns true when the caller may go ahead (already signed in). Otherwise
/// shows the same "Sign in to …" popup as the website and returns false.
bool requireAccount(
  BuildContext context, {
  required String title,
  required String message,
  IconData icon = Icons.bookmark_rounded,
}) {
  if (context.read<AuthProvider>().isLoggedIn) return true;
  showLoginPrompt(context, title: title, message: message, icon: icon);
  return false;
}

/// Bottom sheet with Sign in / Create a free account / Not now.
Future<void> showLoginPrompt(
  BuildContext context, {
  required String title,
  required String message,
  IconData icon = Icons.bookmark_rounded,
}) {
  final isDark = Theme.of(context).brightness == Brightness.dark;
  return showModalBottomSheet<void>(
    context: context,
    useSafeArea: true,
    // Size to the content (default caps sheets at ~half the screen, which
    // clips the buttons on short screens / landscape); scroll if still tight.
    isScrollControlled: true,
    backgroundColor: isDark ? const Color(0xFF161616) : Colors.white,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
    ),
    builder: (sheetCtx) {
      final textPrimary = isDark ? Colors.white : const Color(0xFF1A1A1A);
      final textBody = isDark ? const Color(0xFFCFCFCF) : const Color(0xFF545454);
      final cta = isDark ? const Color(0xFF2E5B5E) : _kTeal;

      void openLogin({required bool register}) {
        Navigator.of(sheetCtx).pop();
        Navigator.of(context).pushNamed('/login', arguments: {'register': register});
      }

      return SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(24, 12, 24, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Center(
              child: Container(
                width: 40,
                height: 4,
                decoration: BoxDecoration(
                  color: textBody.withValues(alpha: 0.3),
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
            ),
            const SizedBox(height: 20),
            Container(
              width: 48,
              height: 48,
              decoration: BoxDecoration(
                color: _kTeal.withValues(alpha: isDark ? 0.35 : 0.12),
                shape: BoxShape.circle,
              ),
              child: Icon(icon, color: isDark ? Colors.white : _kTeal),
            ),
            const SizedBox(height: 16),
            Text(
              title,
              style: TextStyle(
                fontSize: 20,
                fontWeight: FontWeight.w700,
                color: textPrimary,
                letterSpacing: -0.4,
              ),
            ),
            const SizedBox(height: 8),
            Text(message, style: TextStyle(fontSize: 14, height: 1.45, color: textBody)),
            const SizedBox(height: 24),
            SizedBox(
              width: double.infinity,
              height: 50,
              child: FilledButton(
                style: FilledButton.styleFrom(
                  backgroundColor: cta,
                  foregroundColor: Colors.white,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                  textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
                ),
                onPressed: () => openLogin(register: false),
                child: const Text('Sign in'),
              ),
            ),
            const SizedBox(height: 10),
            SizedBox(
              width: double.infinity,
              height: 50,
              child: OutlinedButton(
                style: OutlinedButton.styleFrom(
                  foregroundColor: isDark ? Colors.white : _kTeal,
                  side: BorderSide(color: textBody.withValues(alpha: 0.3)),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                  textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
                ),
                onPressed: () => openLogin(register: true),
                child: const Text('Create a free account'),
              ),
            ),
            const SizedBox(height: 4),
            Center(
              child: TextButton(
                onPressed: () => Navigator.of(sheetCtx).pop(),
                child: Text('Not now', style: TextStyle(color: textBody)),
              ),
            ),
          ],
        ),
      );
    },
  );
}
