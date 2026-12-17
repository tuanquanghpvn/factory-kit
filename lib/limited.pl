# limited.pl SECONDS STATUS_FILE COMMAND [ARG...] : runs COMMAND in a process group of its own,
# for at most SECONDS, and ends that whole group with it. Only a child that made a session or a
# group of its own (setsid) can go on. macOS has no timeout(1).
# While it runs its own pid is in STATUS_FILE.pid: TERM, INT or HUP to that pid stops the
# command too. At the end STATUS_FILE holds "RC SECONDS_TAKEN": RC is the command's own
# (128 + N when signal N ended it), 124 after the time limit, 143 when stopped.
use strict;
use warnings;
use POSIX qw(WNOHANG);

my ($seconds, $status, @command) = @ARGV;
die "usage: limited.pl SECONDS STATUS_FILE COMMAND [ARG...]\n" unless @command;

sub write_file {
  my ($file, $text) = @_;
  open(my $f, '>', "$file.tmp") or die "$file: $!\n";
  print $f "$text\n";
  close($f) or die "$file: $!\n";
  rename("$file.tmp", $file) or die "$file: $!\n";
}

# The first end counts. bash starts background commands with INT ignored; a handler undoes that.
my $rc;
$SIG{$_} = sub { $rc //= 143 } for qw(TERM INT HUP);
$SIG{ALRM} = sub { $rc //= 124 };

unlink $status;
write_file("$status.pid", $$);
my $start = time;
my $pid = fork // die "fork: $!\n";
if (!$pid) {
  $SIG{$_} = 'DEFAULT' for qw(TERM INT HUP ALRM);
  setpgrp(0, 0);
  exec { $command[0] } @command or POSIX::_exit(127);
}
setpgrp($pid, $pid);   # on both sides: no race

# end_group : TERM to the command and the rest of its group, then KILL to what is left after 5 s.
sub end_group {
  for my $signal (qw(TERM KILL)) {
    kill $signal => -$pid;
    for (1 .. 50) {
      waitpid($pid, WNOHANG);
      return unless kill 0 => -$pid;
      select(undef, undef, undef, 0.1);
    }
  }
}

alarm $seconds;
# Looks again every moment: a signal between a check and a blocking wait would be missed.
until (defined $rc) {
  if (waitpid($pid, WNOHANG) == $pid) { $rc //= $? & 127 ? 128 + ($? & 127) : $? >> 8 }
  else { select(undef, undef, undef, 0.1) }
}
end_group();   # after a normal end too: what the command left running
write_file($status, $rc . ' ' . (time - $start));
unlink "$status.pid";
exit $rc;
